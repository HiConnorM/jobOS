import { describe, expect, it } from 'vitest';
import type { CandidateDossier, JobAnalysis } from '@jobos/shared';
import { buildBulletLibrary, scoreBullet, selectSummarySentences, tailorResume } from './tailor.js';

/**
 * Resume tailoring.
 *
 * Most of these tests exist to pin down one property: the tailored resume is
 * made only of things the candidate actually wrote. Selection and ordering are
 * fair game; new claims are not. A test suite for this feature that only
 * checked "did it pick good bullets" would miss the failure that actually
 * matters, which is a resume quietly asserting something untrue.
 */

const DOSSIER: CandidateDossier = {
  profile: {
    fullName: 'Jordan Rivera',
    headline: 'Backend Engineer | Distributed Systems',
    summary:
      'Backend engineer with 6 years building distributed systems. Shipped event-driven services on PostgreSQL and Redis. Comfortable owning deployment and observability. Enjoys mentoring.',
    email: null,
    phone: null,
    location: 'Austin, TX',
    linkedinUrl: null,
    githubUrl: null,
    websiteUrl: null,
    yearsExperience: 6,
    hasCompletedBachelors: false,
    hasCompletedMasters: false,
    hasSecurityClearance: false,
    source: 'resume',
  },
  skills: [
    { name: 'TypeScript', category: 'language', confidence: 'demonstrated', source: 'resume' },
    { name: 'PostgreSQL', category: 'database', confidence: 'demonstrated', source: 'resume' },
    { name: 'Redis', category: 'database', confidence: 'demonstrated', source: 'resume' },
    { name: 'Docker', category: 'devops', confidence: 'demonstrated', source: 'resume' },
    { name: 'AWS', category: 'cloud', confidence: 'exposure', source: 'resume' },
  ],
  experiences: [
    {
      employer: 'Acme Corp',
      title: 'Senior Backend Engineer',
      startDate: '2021-03',
      endDate: null,
      isCurrent: true,
      location: null,
      highlights: [
        'Built an event pipeline in TypeScript processing 2M messages per day.',
        'Tuned PostgreSQL queries, cutting p99 latency by 40%.',
        'Ran a weekly design review for the platform team.',
        'Introduced Redis caching for the pricing service.',
        'Wrote the onboarding guide for new engineers.',
        'Organised the team offsite.',
      ],
      source: 'resume',
      sortOrder: 0,
    },
    {
      employer: 'Beta LLC',
      title: 'Backend Engineer',
      startDate: '2018-06',
      endDate: '2021-02',
      isCurrent: false,
      location: null,
      highlights: ['Designed the billing service and its Docker deployment.'],
      source: 'resume',
      sortOrder: 1,
    },
  ],
  projects: [
    {
      name: 'LedgerKit',
      description: '',
      technologies: ['TypeScript', 'PostgreSQL'],
      url: null,
      highlights: ['Double-entry accounting engine with deterministic reconciliation.'],
      source: 'resume',
      sortOrder: 0,
    },
    {
      name: 'PixelPet',
      description: '',
      technologies: ['Swift'],
      url: null,
      highlights: ['A virtual pet game for iOS.'],
      source: 'resume',
      sortOrder: 1,
    },
  ],
  education: [],
};

const ANALYSIS: JobAnalysis = {
  roleFamilies: ['backend_engineer'],
  primaryRoleFamily: 'backend_engineer',
  seniority: 'senior',
  minYearsExperience: 5,
  maxYearsExperience: null,
  degreeRequirement: 'none',
  clearance: 'none',
  clearanceIsObtainable: false,
  requiresUsCitizenship: false,
  requiredSkills: ['PostgreSQL', 'TypeScript', 'Go'],
  preferredSkills: ['Redis'],
  allSkills: ['PostgreSQL', 'TypeScript', 'Go', 'Redis'],
  hardRequirements: [],
};

const tailored = tailorResume({
  jobId: 1,
  jobTitle: 'Senior Backend Engineer',
  employerName: 'Globex',
  analysis: ANALYSIS,
  dossier: DOSSIER,
  variant: 'software_engineering',
});

describe('buildBulletLibrary', () => {
  it('collects every highlight from roles and projects', () => {
    const library = buildBulletLibrary(DOSSIER);
    expect(library).toHaveLength(9);
    expect(library.filter((b) => b.kind === 'experience')).toHaveLength(7);
    expect(library.filter((b) => b.kind === 'project')).toHaveLength(2);
  });

  /**
   * A bullet earns credit for a skill only when its own text demonstrates it.
   * Crediting it from the role's overall skill list would let an unrelated
   * sentence stand as evidence for something it never mentions.
   */
  it('tags a bullet only with the skills its own text shows', () => {
    const library = buildBulletLibrary(DOSSIER);
    const offsite = library.find((b) => b.text.includes('offsite'))!;
    expect(offsite.skills).toEqual([]);

    const pipeline = library.find((b) => b.text.includes('event pipeline'))!;
    expect(pipeline.skills).toContain('TypeScript');
  });

  it('credits a project bullet with its declared stack', () => {
    const library = buildBulletLibrary(DOSSIER);
    const ledger = library.find((b) => b.context === 'LedgerKit')!;
    expect(ledger.skills).toContain('PostgreSQL');
  });

  it('notices which bullets carry a figure', () => {
    const library = buildBulletLibrary(DOSSIER);
    expect(library.find((b) => b.text.includes('p99'))!.hasMetric).toBe(true);
    expect(library.find((b) => b.text.includes('offsite'))!.hasMetric).toBe(false);
  });

  it('gives every bullet a stable id', () => {
    const first = buildBulletLibrary(DOSSIER).map((b) => b.id);
    const second = buildBulletLibrary(DOSSIER).map((b) => b.id);
    expect(first).toEqual(second);
    expect(new Set(first).size).toBe(first.length);
  });
});

describe('scoreBullet', () => {
  const library = buildBulletLibrary(DOSSIER);
  const score = (fragment: string) =>
    scoreBullet(
      library.find((b) => b.text.includes(fragment))!,
      ANALYSIS,
    );

  it('ranks evidence for a required skill above a preferred one', () => {
    expect(score('PostgreSQL queries').relevance).toBeGreaterThan(score('Redis caching').relevance);
  });

  it('ranks any relevant bullet above an unrelated one', () => {
    expect(score('Redis caching').relevance).toBeGreaterThan(score('offsite').relevance);
  });

  it('reports which of the posting’s skills a bullet actually proves', () => {
    expect(score('PostgreSQL queries').matched).toContain('PostgreSQL');
    expect(score('offsite').matched).toEqual([]);
  });
});

describe('tailorResume — honesty', () => {
  /**
   * The property that matters most. Every sentence on the tailored resume must
   * appear verbatim in the candidate's dossier.
   */
  it('uses only sentences the candidate actually wrote', () => {
    const written = new Set([
      ...DOSSIER.experiences.flatMap((e) => e.highlights),
      ...DOSSIER.projects.flatMap((p) => p.highlights),
    ]);

    for (const experience of tailored.experiences) {
      for (const bullet of [...experience.bullets, ...experience.omitted]) {
        expect(written.has(bullet.text)).toBe(true);
      }
    }
  });

  it('never lists a skill the candidate does not have', () => {
    const owned = new Set(DOSSIER.skills.map((s) => s.name));
    for (const skill of tailored.skills) expect(owned.has(skill.name)).toBe(true);
  });

  /** Go is required by the posting and absent from the resume. */
  it('reports an unmet requirement as a gap instead of implying it', () => {
    expect(tailored.gaps).toContain('Go');
    const everything = JSON.stringify({
      experiences: tailored.experiences,
      projects: tailored.projects,
      skills: tailored.skills,
      summary: tailored.summary,
    });
    expect(everything).not.toMatch(/\bGo\b(?!ogle)/);
  });

  it('preserves a skill’s real confidence rather than promoting it', () => {
    const aws = tailored.skills.find((s) => s.name === 'AWS');
    if (aws) expect(aws.confidence).toBe('exposure');
  });

  it('keeps employment dates exactly as recorded', () => {
    const acme = tailored.experiences.find((e) => e.employer === 'Acme Corp')!;
    expect(acme.startDate).toBe('2021-03');
    expect(acme.isCurrent).toBe(true);
  });

  /**
   * Reordering roles to flatter a posting misrepresents a career, so only the
   * bullets within a role move.
   */
  it('leaves employment history in its real order', () => {
    expect(tailored.experiences.map((e) => e.employer)).toEqual(['Acme Corp', 'Beta LLC']);
  });
});

describe('tailorResume — selection', () => {
  it('leads each role with a bullet that evidences a required skill', () => {
    const acme = tailored.experiences.find((e) => e.employer === 'Acme Corp')!;
    expect(acme.bullets[0]!.matched.length).toBeGreaterThan(0);
    // The two strongest bullets here are genuinely comparable — each proves one
    // required skill and carries a figure — so either leading is correct. What
    // must not happen is an unrelated bullet reaching the top.
    expect(acme.bullets[0]!.text).not.toContain('offsite');
    expect(
      acme.bullets
        .slice(0, 2)
        .map((b) => b.text)
        .join(' '),
    ).toContain('PostgreSQL');
  });

  it('drops the least relevant bullets when a role has too many', () => {
    const acme = tailored.experiences.find((e) => e.employer === 'Acme Corp')!;
    expect(acme.bullets).toHaveLength(5);
    expect(acme.omitted.map((b) => b.text).join(' ')).toContain('offsite');
  });

  it('keeps what it dropped, so the choice can be reviewed', () => {
    const acme = tailored.experiences.find((e) => e.employer === 'Acme Corp')!;
    expect(acme.bullets.length + acme.omitted.length).toBe(6);
  });

  it('picks the projects that match and leaves the unrelated one out', () => {
    expect(tailored.projects.map((p) => p.name)).toContain('LedgerKit');
    expect(tailored.projects.map((p) => p.name)).not.toContain('PixelPet');
  });

  it('orders skills by what the posting asked for', () => {
    const names = tailored.skills.map((s) => s.name);
    expect(names.indexOf('PostgreSQL')).toBeLessThan(names.indexOf('Docker'));
  });

  it('ties requirements to the bullet that evidences them', () => {
    const postgres = tailored.evidence.find((e) => e.requirement === 'PostgreSQL');
    expect(postgres).toBeDefined();
    expect(postgres!.bulletText).toContain('PostgreSQL');
  });

  it('explains each choice in plain language', () => {
    expect(tailored.rationale.join(' ')).toMatch(/dropping|projects|requirement/i);
  });
});

describe('selectSummarySentences', () => {
  it('keeps the candidate’s sentences verbatim and in order', () => {
    const chosen = selectSummarySentences(DOSSIER.profile.summary!, ANALYSIS);
    const original = DOSSIER.profile.summary!;
    for (const sentence of chosen) expect(original).toContain(sentence);

    const positions = chosen.map((s) => original.indexOf(s));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('prefers the sentences that speak to the posting', () => {
    const chosen = selectSummarySentences(DOSSIER.profile.summary!, ANALYSIS);
    expect(chosen.join(' ')).toContain('PostgreSQL');
    expect(chosen.join(' ')).not.toContain('mentoring');
  });

  it('returns a short summary untouched rather than trimming it to nothing', () => {
    expect(selectSummarySentences('One sentence only.', ANALYSIS)).toEqual(['One sentence only.']);
    expect(selectSummarySentences('', ANALYSIS)).toEqual([]);
  });
});

describe('tailorResume — degenerate input', () => {
  it('handles a dossier with no projects or bullets', () => {
    const bare: CandidateDossier = {
      ...DOSSIER,
      experiences: [{ ...DOSSIER.experiences[0]!, highlights: [] }],
      projects: [],
    };

    const result = tailorResume({
      jobId: 2,
      jobTitle: 'Backend Engineer',
      employerName: 'Globex',
      analysis: ANALYSIS,
      dossier: bare,
      variant: 'software_engineering',
    });

    expect(result.experiences[0]!.bullets).toEqual([]);
    expect(result.projects).toEqual([]);
    // Requirements it cannot evidence must still be reported honestly.
    expect(result.gaps).toContain('Go');
  });

  it('handles a posting that asks for nothing in particular', () => {
    const vague: JobAnalysis = {
      ...ANALYSIS,
      requiredSkills: [],
      preferredSkills: [],
      allSkills: [],
    };
    const result = tailorResume({
      jobId: 3,
      jobTitle: 'Engineer',
      employerName: 'Globex',
      analysis: vague,
      dossier: DOSSIER,
      variant: 'software_engineering',
    });

    expect(result.gaps).toEqual([]);
    expect(result.experiences[0]!.bullets.length).toBeGreaterThan(0);
  });
});
