import { describe, expect, it } from 'vitest';
import { classifyRemoteType } from './remote.js';
import { detectDegreeRequirement } from './degree.js';
import { detectClearance } from './clearance.js';
import { detectExperienceYears } from './experience.js';
import { detectSeniority } from './seniority.js';
import { splitRequirementSections } from './requirements.js';
import { parseLocations } from './location.js';
import { DEFAULT_METRO_AREAS } from '@jobos/shared';

const metros = DEFAULT_METRO_AREAS;
const loc = (raw: string) => parseLocations(raw, metros);

describe('classifyRemoteType', () => {
  it('trusts the provider field above everything else', () => {
    expect(
      classifyRemoteType({
        providerWorkplaceType: 'Hybrid',
        locations: loc('Remote (US)'),
        title: 'Backend Engineer',
        descriptionText: 'Fully remote role.',
      }),
    ).toBe('hybrid');
  });

  it('classifies an all-remote location list as remote', () => {
    expect(
      classifyRemoteType({
        locations: loc('Remote (US)'),
        title: 'Backend Engineer',
        descriptionText: '',
      }),
    ).toBe('remote');
  });

  it('detects hybrid from a days-in-office phrase', () => {
    expect(
      classifyRemoteType({
        locations: loc('Columbus, OH'),
        title: 'Backend Engineer',
        descriptionText: 'We work 3 days per week in the office.',
      }),
    ).toBe('hybrid');
  });

  it('detects an explicit onsite mandate', () => {
    expect(
      classifyRemoteType({
        locations: loc('Columbus, OH'),
        title: 'Backend Engineer',
        descriptionText: 'This is an on-site position; no remote work is available.',
      }),
    ).toBe('onsite');
  });

  it('treats a concrete city with no remote language as onsite', () => {
    expect(
      classifyRemoteType({
        locations: loc('Columbus, OH'),
        title: 'Backend Engineer',
        descriptionText: 'You will build APIs with our platform team.',
      }),
    ).toBe('onsite');
  });

  it('does not call a job remote because benefits boilerplate mentions remote', () => {
    const description = `${'We build payments infrastructure. '.repeat(300)}Our benefits include a remote work stipend.`;
    expect(
      classifyRemoteType({
        locations: loc('Columbus, OH'),
        title: 'Backend Engineer',
        descriptionText: description,
      }),
    ).toBe('onsite');
  });

  it('returns unknown when there is nothing to go on', () => {
    expect(
      classifyRemoteType({ locations: [], title: 'Backend Engineer', descriptionText: '' }),
    ).toBe('unknown');
  });

  it('reads remote out of the title', () => {
    expect(
      classifyRemoteType({
        locations: [],
        title: 'Backend Engineer (Remote)',
        descriptionText: '',
      }),
    ).toBe('remote');
  });
});

describe('detectDegreeRequirement', () => {
  it('separates a hard requirement from a preference', () => {
    expect(
      detectDegreeRequirement("Bachelor's degree in Computer Science is required.").requirement,
    ).toBe('required');
    expect(detectDegreeRequirement("Bachelor's degree preferred.").requirement).toBe('preferred');
  });

  it('recognises the equivalent-experience escape hatch', () => {
    expect(
      detectDegreeRequirement("Bachelor's degree or equivalent practical experience.").requirement,
    ).toBe('or_equivalent_experience');
    expect(
      detectDegreeRequirement('BS in Engineering or equivalent work experience required.')
        .requirement,
    ).toBe('or_equivalent_experience');
  });

  it('honours explicit no-degree language', () => {
    expect(
      detectDegreeRequirement('No degree required — we care about what you have built.')
        .requirement,
    ).toBe('or_equivalent_experience');
  });

  it('flags a hard advanced-degree gate separately', () => {
    expect(detectDegreeRequirement('PhD in Machine Learning required.').requirement).toBe(
      'advanced_required',
    );
    expect(
      detectDegreeRequirement("Master's degree required in a technical field.").requirement,
    ).toBe('advanced_required');
  });

  it('does not treat a preferred advanced degree as a hard gate', () => {
    expect(detectDegreeRequirement("Master's degree preferred.").requirement).toBe('preferred');
  });

  it('lets the softest reading win when a posting says both', () => {
    const text =
      "Bachelor's degree required. Bachelor's degree or equivalent experience will be considered.";
    expect(detectDegreeRequirement(text).requirement).toBe('or_equivalent_experience');
  });

  it('returns none when no degree is mentioned', () => {
    expect(
      detectDegreeRequirement('You will build backend services in TypeScript.').requirement,
    ).toBe('none');
  });

  it('keeps the matched sentence as evidence', () => {
    const result = detectDegreeRequirement("A Bachelor's degree is required for this role.");
    expect(result.evidence).toContain('Bachelor');
  });
});

describe('detectClearance', () => {
  it('detects each clearance level', () => {
    expect(detectClearance('Active Secret clearance required.').level).toBe('secret');
    expect(detectClearance('Must hold an active Top Secret clearance.').level).toBe('top_secret');
    expect(detectClearance('TS/SCI with CI poly required.').level).toBe('ts_sci');
    expect(detectClearance('Public Trust suitability required.').level).toBe('public_trust');
    expect(detectClearance('A security clearance is required.').level).toBe('unspecified');
  });

  it('separates "must already hold" from "able to obtain"', () => {
    const held = detectClearance('Candidates must currently hold an active Secret clearance.');
    expect(held.level).toBe('secret');
    expect(held.isObtainable).toBe(false);

    const obtainable = detectClearance(
      'Must be able to obtain a Secret clearance; we will sponsor.',
    );
    expect(obtainable.level).toBe('secret');
    expect(obtainable.isObtainable).toBe(true);
  });

  it('does not mark obtainable when the posting also demands a current clearance', () => {
    const text =
      'Ability to obtain a clearance. Applicants must currently hold an active Secret clearance.';
    expect(detectClearance(text).isObtainable).toBe(false);
  });

  it('detects US citizenship requirements independently', () => {
    const result = detectClearance('Must be a U.S. citizen due to ITAR restrictions.');
    expect(result.requiresUsCitizenship).toBe(true);
    expect(result.citizenshipEvidence).toContain('citizen');
  });

  it('returns none for an ordinary posting', () => {
    const result = detectClearance('You will build REST APIs and mentor other engineers.');
    expect(result.level).toBe('none');
    expect(result.requiresUsCitizenship).toBe(false);
  });
});

describe('detectExperienceYears', () => {
  it('parses a plain minimum', () => {
    expect(detectExperienceYears('5+ years of professional software experience.').min).toBe(5);
  });

  it('parses a range', () => {
    const result = detectExperienceYears('You have 5-7 years of backend engineering experience.');
    expect(result.min).toBe(5);
    expect(result.max).toBe(7);
  });

  it('parses spelled-out numbers', () => {
    expect(detectExperienceYears('At least three years of hands-on experience.').min).toBe(3);
  });

  it('keeps the lowest credible requirement when several are listed', () => {
    const text = [
      '8+ years of professional engineering experience.',
      '3+ years of experience working with Kubernetes.',
    ].join('\n');
    expect(detectExperienceYears(text).min).toBe(3);
  });

  it('ignores tenure and vacation phrasing', () => {
    expect(detectExperienceYears('We have been in business for 20 years.').min).toBeNull();
    expect(
      detectExperienceYears('Enjoy 4 years of accrued vacation experience benefits.').min,
    ).toBeNull();
  });

  it('returns null when no requirement is stated', () => {
    expect(detectExperienceYears('You will own our billing service.').min).toBeNull();
  });
});

describe('detectSeniority', () => {
  it('reads the level from the title', () => {
    expect(detectSeniority('Senior Backend Engineer', '', null).level).toBe('senior');
    expect(detectSeniority('Staff Software Engineer', '', null).level).toBe('staff');
    expect(detectSeniority('Principal Engineer', '', null).level).toBe('principal');
    expect(detectSeniority('Junior Developer', '', null).level).toBe('junior');
    expect(detectSeniority('Engineering Manager', '', null).level).toBe('manager');
    expect(detectSeniority('Director of Engineering', '', null).level).toBe('director');
  });

  it('does not read plain "senior" out of "senior staff"', () => {
    expect(detectSeniority('Senior Staff Engineer', '', null).level).toBe('principal');
  });

  it('reads roman numerals as levels', () => {
    expect(detectSeniority('Software Engineer II', '', null).level).toBe('mid');
    expect(detectSeniority('Software Engineer III', '', null).level).toBe('senior');
  });

  it('falls back to years when the title has no level', () => {
    expect(detectSeniority('Software Engineer', '', 9).level).toBe('lead');
    expect(detectSeniority('Software Engineer', '', 1).level).toBe('entry');
  });

  it('lets a large years requirement override an understated title', () => {
    expect(detectSeniority('Software Engineer', '', 13).level).toBe('staff');
  });

  it('detects leadership and architecture expectations', () => {
    const result = detectSeniority(
      'Software Engineer',
      'You will mentor engineers and own the architecture of our platform.',
      null,
    );
    expect(result.hasLeadershipExpectation).toBe(true);
    expect(result.hasArchitectureOwnership).toBe(true);
    expect(result.level).toBe('senior');
  });
});

describe('splitRequirementSections', () => {
  const description = [
    'About the role',
    'You will build backend services.',
    'Requirements',
    '• 5+ years of TypeScript experience',
    '• Strong PostgreSQL knowledge',
    'Nice to have',
    '• Kubernetes experience',
    '• Terraform',
    'Benefits',
    '• Unlimited PTO with AWS credits',
  ].join('\n');

  it('routes bullets into the right sections', () => {
    const sections = splitRequirementSections(description);
    expect(sections.required).toContain('TypeScript');
    expect(sections.required).toContain('PostgreSQL');
    expect(sections.preferred).toContain('Kubernetes');
    expect(sections.preferred).toContain('Terraform');
    expect(sections.required).not.toContain('Kubernetes');
  });

  it('keeps benefits boilerplate out of the requirement sections', () => {
    const sections = splitRequirementSections(description);
    expect(sections.required).not.toContain('AWS');
    expect(sections.preferred).not.toContain('AWS');
    expect(sections.other).toContain('AWS');
  });

  it('moves inline "is a plus" bullets into preferred', () => {
    const text = ['Requirements', '• Go experience is a big plus', '• 5 years of Node.js'].join(
      '\n',
    );
    const sections = splitRequirementSections(text);
    expect(sections.preferred).toContain('Go experience');
    expect(sections.required).toContain('Node.js');
  });

  it('does not treat a long sentence starting with a heading word as a heading', () => {
    const text =
      'Requirements for this role are shaped by our customers and evolve constantly across every quarter of the year.';
    const sections = splitRequirementSections(text);
    expect(sections.other).toContain('Requirements for this role');
  });

  it('handles empty input', () => {
    expect(splitRequirementSections('')).toEqual({ required: '', preferred: '', other: '' });
  });
});
