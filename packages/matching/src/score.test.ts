import { describe, expect, it } from 'vitest';
import type { NormalizedJob } from '@jobos/shared';
import { DEFAULT_SCORE_WEIGHTS } from '@jobos/shared';
import { analyzeJob } from './analyze.js';
import { scoreJob, type ScoreContext } from './score.js';
import { parseLocations } from './parsers/location.js';
import { parseSalaryFromText } from './parsers/salary.js';
import { CANDIDATE, METROS, SEARCH_PROFILE } from '../../../tests/fixtures/candidate.js';

const NOW = new Date('2026-08-27T12:00:00.000Z');

const context: ScoreContext = {
  candidate: CANDIDATE,
  profile: SEARCH_PROFILE,
  metros: METROS,
  weights: DEFAULT_SCORE_WEIGHTS,
  now: NOW,
};

type JobInput = Pick<
  NormalizedJob,
  'title' | 'descriptionText' | 'remoteType' | 'locations' | 'salary' | 'postedAt'
> & { companyName?: string };

function job(overrides: Partial<JobInput> & { title: string; descriptionText: string }): JobInput {
  const base: JobInput = {
    remoteType: 'remote',
    locations: parseLocations('Remote (US)', METROS),
    salary: null,
    postedAt: '2026-08-25T00:00:00.000Z',
    companyName: 'Example Corp',
    ...overrides,
  };
  // Mirror the normalisation pipeline: when a provider supplies no structured
  // compensation, the adapter falls back to parsing it out of the description.
  if (base.salary === null && !('salary' in overrides)) {
    base.salary = parseSalaryFromText(base.descriptionText);
  }
  return base;
}

function run(input: JobInput, ctx: Partial<ScoreContext> = {}) {
  const analysis = analyzeJob(input);
  return scoreJob(input, analysis, { ...context, ...ctx });
}

const IDEAL_BACKEND = job({
  title: 'Senior Backend Engineer',
  companyName: 'Example Corp',
  descriptionText: [
    'We are building distributed systems that process millions of events daily.',
    'Requirements',
    '• 5+ years of professional backend engineering experience',
    '• Strong TypeScript and Node.js skills',
    '• Deep PostgreSQL and Redis experience',
    '• Experience designing REST APIs and microservices',
    '• Comfortable with Docker and CI/CD',
    'Nice to have',
    '• Kubernetes experience',
    '• Terraform',
    'The base salary range for this role is $140,000 - $175,000 per year.',
  ].join('\n'),
  salary: null,
});

describe('scoreJob — a strong match', () => {
  const result = run(IDEAL_BACKEND);

  it('scores an on-target backend role highly', () => {
    expect(result.score).toBeGreaterThanOrEqual(85);
    expect(result.tier).toBe('excellent');
  });

  it('never returns a score without an explanation', () => {
    expect(result.explanation.strengths.length).toBeGreaterThan(0);
    expect(result.explanation.risks.length).toBeGreaterThan(0);
  });

  it('names the specific matched technologies', () => {
    expect(result.matchedSkills).toEqual(
      expect.arrayContaining(['TypeScript', 'Node.js', 'PostgreSQL', 'Redis']),
    );
    expect(result.explanation.strengths.join(' ')).toContain('TypeScript');
  });

  it('reports genuinely missing skills rather than hiding them', () => {
    expect(result.missingSkills).toContain('Kubernetes');
    expect(result.missingSkills).toContain('Terraform');
  });

  it('accounts for all ten scoring dimensions', () => {
    expect(result.dimensions).toHaveLength(10);
    const total = result.dimensions.reduce((sum, d) => sum + d.weight, 0);
    expect(total).toBe(100);
  });

  it('recommends the software-engineering resume', () => {
    expect(result.recommendedResumeVariant).toBe('software_engineering');
  });

  it('is deterministic — the same inputs always produce the same score', () => {
    const again = run(IDEAL_BACKEND);
    expect(again.score).toBe(result.score);
    expect(again.explanation).toEqual(result.explanation);
  });
});

describe('scoreJob — hard requirements', () => {
  it('heavily penalises an active clearance requirement', () => {
    const cleared = run(
      job({
        ...IDEAL_BACKEND,
        title: 'Senior Backend Engineer',
        descriptionText: `${IDEAL_BACKEND.descriptionText}\nApplicants must currently hold an active TS/SCI clearance.`,
      }),
    );
    expect(cleared.score).toBeLessThan(run(IDEAL_BACKEND).score - 30);
    expect(cleared.penalties.map((p) => p.code)).toContain('clearance_required');
  });

  it('applies only a light penalty when a clearance can be obtained', () => {
    const obtainable = run(
      job({
        ...IDEAL_BACKEND,
        descriptionText: `${IDEAL_BACKEND.descriptionText}\nMust be able to obtain a Secret clearance; we will sponsor.`,
      }),
    );
    const codes = obtainable.penalties.map((p) => p.code);
    expect(codes).toContain('clearance_obtainable');
    expect(codes).not.toContain('clearance_required');
  });

  it('does not reject every posting that mentions a degree', () => {
    const preferred = run(
      job({
        ...IDEAL_BACKEND,
        descriptionText: `${IDEAL_BACKEND.descriptionText}\nBachelor's degree preferred.`,
      }),
    );
    expect(preferred.penalties.map((p) => p.code)).not.toContain('degree_required');
    expect(preferred.tier).not.toBe('deprioritized');
  });

  it('applies no degree penalty when equivalent experience is accepted', () => {
    const equivalent = run(
      job({
        ...IDEAL_BACKEND,
        descriptionText: `${IDEAL_BACKEND.descriptionText}\nBachelor's degree or equivalent practical experience.`,
      }),
    );
    expect(equivalent.penalties.map((p) => p.code)).not.toContain('degree_required');
  });

  it('applies a moderate penalty for a hard degree requirement', () => {
    const required = run(
      job({
        ...IDEAL_BACKEND,
        descriptionText: `${IDEAL_BACKEND.descriptionText}\nA Bachelor's degree in Computer Science is required.`,
      }),
    );
    const penalty = required.penalties.find((p) => p.code === 'degree_required');
    expect(penalty).toBeDefined();
    // Present but survivable: a degree-required posting is worth reviewing.
    expect(penalty!.points).toBeLessThan(20);
  });

  it('heavily penalises a role demanding far more experience than held', () => {
    const senior = run(
      job({
        title: 'Software Engineer',
        descriptionText: [
          'Requirements',
          '• 15+ years of professional software engineering experience',
          '• Strong TypeScript and Node.js skills',
        ].join('\n'),
      }),
    );
    expect(senior.penalties.map((p) => p.code)).toContain('experience_far_gap');
    expect(senior.tier).toBe('deprioritized');
  });

  it('penalises principal and director scope', () => {
    const principal = run(job({ ...IDEAL_BACKEND, title: 'Principal Software Engineer' }));
    expect(principal.penalties.map((p) => p.code)).toContain('seniority_far_above');
  });

  it('penalises a people-management role', () => {
    const manager = run(job({ ...IDEAL_BACKEND, title: 'Engineering Manager' }));
    expect(manager.penalties.map((p) => p.code)).toContain('people_management');
  });

  it('does not discard a Senior role that otherwise fits', () => {
    expect(run(job({ ...IDEAL_BACKEND, title: 'Senior Backend Engineer' })).tier).toBe('excellent');
  });
});

describe('scoreJob — location', () => {
  it('rewards a job in a target metro', () => {
    const columbus = run(
      job({
        ...IDEAL_BACKEND,
        remoteType: 'hybrid',
        locations: parseLocations('Dublin, OH', METROS),
      }),
    );
    const dim = columbus.dimensions.find((d) => d.dimension === 'location')!;
    expect(dim.ratio).toBeGreaterThan(0.8);
    expect(dim.detail).toContain('Columbus');
  });

  it('penalises a location outside every target', () => {
    const sf = run(
      job({
        ...IDEAL_BACKEND,
        remoteType: 'onsite',
        locations: parseLocations('San Francisco, CA', METROS),
      }),
    );
    const dim = sf.dimensions.find((d) => d.dimension === 'location')!;
    expect(dim.ratio).toBeLessThan(0.3);
  });

  it('scores a non-US role at zero for location', () => {
    const london = run(
      job({
        ...IDEAL_BACKEND,
        remoteType: 'onsite',
        locations: parseLocations('London, United Kingdom', METROS),
      }),
    );
    expect(london.dimensions.find((d) => d.dimension === 'location')!.ratio).toBe(0);
  });

  it('penalises a non-US job hard enough to drop it out of the queue', () => {
    // Seen live: "Forward Deployed Engineer — Saudi Arabia" was the top match.
    // A job the candidate cannot take is not a 5-point deduction.
    const abroad = run(
      job({
        ...IDEAL_BACKEND,
        title: 'Forward Deployed Engineer',
        remoteType: 'remote',
        locations: parseLocations('Remote (Italy)', METROS),
      }),
    );
    expect(abroad.penalties.map((p) => p.code)).toContain('outside_us');
    expect(abroad.tier).not.toBe('excellent');
    expect(abroad.tier).not.toBe('strong');
  });

  it('does not penalise a US job for location', () => {
    const domestic = run(IDEAL_BACKEND);
    expect(domestic.penalties.map((p) => p.code)).not.toContain('outside_us');
  });

  it('does not penalise a multi-region posting that includes the US', () => {
    const global = run(
      job({
        ...IDEAL_BACKEND,
        remoteType: 'remote',
        locations: parseLocations('Remote (US); Remote (Canada); London, United Kingdom', METROS),
      }),
    );
    expect(global.penalties.map((p) => p.code)).not.toContain('outside_us');
  });
});

describe('scoreJob — compensation', () => {
  it('never discards a job just because salary is unpublished', () => {
    const noSalary = run(job({ ...IDEAL_BACKEND, salary: null }));
    expect(noSalary.dimensions.find((d) => d.dimension === 'compensation')!.ratio).toBeGreaterThan(
      0.5,
    );
    expect(noSalary.tier).not.toBe('deprioritized');
  });

  it('rewards a range that meets the target', () => {
    const paid = run(
      job({
        ...IDEAL_BACKEND,
        salary: {
          min: 150_000,
          max: 190_000,
          currency: 'USD',
          period: 'year',
          annualMin: 150_000,
          annualMax: 190_000,
          raw: '$150K – $190K',
          source: 'structured',
        },
      }),
    );
    expect(paid.dimensions.find((d) => d.dimension === 'compensation')!.ratio).toBe(1);
  });

  it('ignores a foreign-currency salary rather than comparing it to a dollar target', () => {
    // Seen live: a 1,250,000 DKK range scored as if it paid $1.25M.
    const foreign = run(
      job({
        ...IDEAL_BACKEND,
        salary: {
          min: 750_000,
          max: 1_250_000,
          currency: 'DKK',
          period: 'year',
          annualMin: 750_000,
          annualMax: 1_250_000,
          raw: 'DKK 750,000 - 1,250,000',
          source: 'parsed_text',
        },
      }),
    );
    const dimension = foreign.dimensions.find((d) => d.dimension === 'compensation')!;
    expect(dimension.ratio).toBeLessThan(1);
    expect(dimension.detail).toMatch(/DKK|not comparable/i);
  });

  it('penalises a range far below the configured minimum', () => {
    const lowPaid = run(
      job({
        ...IDEAL_BACKEND,
        salary: {
          min: 45_000,
          max: 55_000,
          currency: 'USD',
          period: 'year',
          annualMin: 45_000,
          annualMax: 55_000,
          raw: '$45K – $55K',
          source: 'structured',
        },
      }),
    );
    expect(lowPaid.penalties.map((p) => p.code)).toContain('salary_far_below');
  });
});

describe('scoreJob — role fit', () => {
  it('scores an AI automation role well and recommends that resume', () => {
    const ai = run(
      job({
        title: 'AI Automation Engineer',
        descriptionText: [
          'Requirements',
          '• Experience building with LLM APIs such as OpenAI or Anthropic',
          '• Strong TypeScript and Node.js',
          '• Workflow automation experience with tools like n8n or Zapier',
          '• Comfortable integrating third-party APIs and webhooks',
        ].join('\n'),
      }),
    );
    expect(ai.score).toBeGreaterThanOrEqual(80);
    expect(ai.recommendedResumeVariant).toBe('ai_automation');
  });

  it('recommends the implementation resume for integration work', () => {
    const impl = run(
      job({
        title: 'Technical Implementation Engineer',
        descriptionText: [
          'Requirements',
          '• Systems integration and data migration experience',
          '• Run user acceptance testing with clients',
          '• Strong SQL and REST API skills',
          '• Requirements gathering with stakeholders',
        ].join('\n'),
      }),
    );
    expect(impl.recommendedResumeVariant).toBe('systems_implementation');
  });

  it('recommends the project resume for technical project management', () => {
    const tpm = run(
      job({
        title: 'Technical Project Manager',
        descriptionText: [
          'Requirements',
          '• Run software delivery projects end to end',
          '• Coordinate vendors and stakeholders',
          '• Agile and sprint planning experience',
        ].join('\n'),
      }),
    );
    expect(tpm.recommendedResumeVariant).toBe('technical_project');
  });

  it('deprioritises a role outside the technology market', () => {
    const sales = run(
      job({
        title: 'Account Executive, Enterprise',
        descriptionText: 'Own a book of business and hit quota. Salesforce experience required.',
      }),
    );
    expect(sales.dimensions.find((d) => d.dimension === 'roleTitle')!.ratio).toBe(0);
    expect(sales.tier).toBe('deprioritized');
  });
});

describe('scoreJob — honesty about the profile', () => {
  it('does not treat exposure-level AWS as a demonstrated skill', () => {
    const awsHeavy = run(
      job({
        title: 'Backend Engineer',
        descriptionText: [
          'Requirements',
          '• Deep AWS experience across EC2, S3, and Lambda',
          '• Terraform and Kubernetes in production',
        ].join('\n'),
      }),
    );
    const strengths = awsHeavy.explanation.strengths.join(' ');
    const partials = awsHeavy.explanation.partials.join(' ');
    expect(strengths).not.toContain('AWS');
    expect(partials).toContain('AWS (exposure only)');
  });

  it('gives partial credit through a related skill and says so', () => {
    const nodeJob = run(
      job({
        title: 'Backend Engineer',
        descriptionText: ['Requirements', '• Strong Express.js experience'].join('\n'),
      }),
    );
    expect(nodeJob.matchedSkills).toContain('Express');
  });
});

describe('scoreJob — recency and adjustments', () => {
  it('scores a fresh posting above a stale one', () => {
    const fresh = run(job({ ...IDEAL_BACKEND, postedAt: NOW.toISOString() }));
    const stale = run(job({ ...IDEAL_BACKEND, postedAt: '2026-01-01T00:00:00.000Z' }));
    expect(fresh.score).toBeGreaterThan(stale.score);
  });

  it('applies a manual score adjustment from user feedback', () => {
    const base = run(IDEAL_BACKEND);
    const boosted = run(IDEAL_BACKEND, { scoreAdjustment: -20 });
    expect(boosted.score).toBe(Math.max(0, base.score - 20));
  });

  it('honours excluded terms from the search profile', () => {
    const excluded = run(IDEAL_BACKEND, {
      profile: { ...SEARCH_PROFILE, excludedTerms: ['distributed systems'] },
    });
    expect(excluded.penalties.map((p) => p.code)).toContain('excluded_term');
  });

  it('honours excluded companies', () => {
    const excluded = run(IDEAL_BACKEND, {
      profile: { ...SEARCH_PROFILE, excludedCompanies: ['Example Corp'] },
    });
    expect(excluded.penalties.map((p) => p.code)).toContain('excluded_company');
  });

  it('keeps the score inside 0..100 under extreme penalties', () => {
    const awful = run(
      job({
        title: 'Principal Engineer',
        descriptionText: [
          'Requirements',
          '• 20+ years of experience',
          '• Active TS/SCI clearance required; must currently hold',
          '• PhD required',
        ].join('\n'),
        remoteType: 'onsite',
        locations: parseLocations('London, United Kingdom', METROS),
      }),
    );
    expect(awful.score).toBeGreaterThanOrEqual(0);
    expect(awful.score).toBeLessThanOrEqual(100);
  });
});

describe('scoreJob — weight configuration', () => {
  it('respects custom weights', () => {
    const compHeavy = run(IDEAL_BACKEND, {
      weights: { ...DEFAULT_SCORE_WEIGHTS, compensation: 40, requiredSkills: 5 },
    });
    const compDim = compHeavy.dimensions.find((d) => d.dimension === 'compensation')!;
    expect(compDim.weight).toBe(40);
  });

  it('still normalises to 0..100 when weights do not sum to 100', () => {
    const result = run(IDEAL_BACKEND, {
      weights: { ...DEFAULT_SCORE_WEIGHTS, roleTitle: 60 },
    });
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });
});

describe('postings the matcher cannot read', () => {
  /**
   * The failure this guards against is subtle and was found in a live run: a
   * 4,500-character Solidity posting yielded two recognisable skills, so the
   * skill dimensions scored neutral, nothing was missing, and it took the top
   * slot in the daily queue ahead of jobs that genuinely fit.
   */
  const OPAQUE = job({
    title: 'Solidity Compiler Frontend Engineer',
    descriptionText: [
      'We are hiring a compiler engineer for our on-chain toolchain.',
      'Requirements',
      ...Array.from(
        { length: 14 },
        (_, i) =>
          `• Deep expertise in zero-knowledge circuits, formal verification of bytecode, and elliptic-curve pairings (area ${i}).`,
      ),
    ].join('\n'),
  });

  it('penalises a long description that yielded almost no requirements', () => {
    const result = run(OPAQUE);
    const penalty = result.penalties.find((p) => p.code === 'requirements_unreadable');
    expect(penalty).toBeDefined();
    expect(penalty!.evidence).toMatch(/recognisable skill/i);
  });

  it('says so in the risks, rather than quietly deducting', () => {
    const result = run(OPAQUE);
    expect(result.explanation.risks.join(' ')).toMatch(/could not be read|requirements/i);
  });

  it('does not penalise a short posting that simply says little', () => {
    const brief = run(
      job({ title: 'Backend Engineer', descriptionText: 'Backend engineer wanted. Apply within.' }),
    );
    expect(brief.penalties.find((p) => p.code === 'requirements_unreadable')).toBeUndefined();
  });

  it('does not penalise a long posting that was read successfully', () => {
    const understood = run(IDEAL_BACKEND);
    expect(understood.penalties.find((p) => p.code === 'requirements_unreadable')).toBeUndefined();
  });

  /** The behaviour that actually matters: it stops outranking real matches. */
  it('ranks an unreadable posting below one that was understood', () => {
    expect(run(OPAQUE).score).toBeLessThan(run(IDEAL_BACKEND).score);
  });
});
