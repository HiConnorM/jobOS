import type { HardRequirement, JobAnalysis, NormalizedJob, RoleFamily } from '@jobos/shared';
import { detectClearance, CLEARANCE_LABELS } from './parsers/clearance.js';
import { detectDegreeRequirement } from './parsers/degree.js';
import { detectExperienceYears } from './parsers/experience.js';
import { detectSeniority } from './parsers/seniority.js';
import { splitRequirementSections } from './parsers/requirements.js';
import { extractSkills } from './parsers/skills.js';
import { classifyTitle, primaryRoleFamily } from './parsers/roles.js';

/**
 * Derive everything the scorer needs from a posting, without reference to the
 * candidate. Keeping analysis candidate-independent means it can be cached with
 * the job and reused when weights or the profile change.
 */
export function analyzeJob(
  job: Pick<NormalizedJob, 'title' | 'descriptionText' | 'remoteType' | 'locations'>,
): JobAnalysis {
  const text = job.descriptionText ?? '';
  const sections = splitRequirementSections(text);

  const titleMatches = classifyTitle(job.title);
  const roleFamilies: RoleFamily[] = titleMatches.map((m) => m.family);

  const experience = detectExperienceYears(text);
  const seniority = detectSeniority(job.title, text, experience.min);
  const degree = detectDegreeRequirement(text);
  const clearance = detectClearance(text);

  // Skills mentioned in a requirements block are required; the rest are
  // treated as preferred so a technology named only in company boilerplate
  // does not become a hard gap.
  const requiredSkills = extractSkills(sections.required).map((s) => s.canonical);
  const preferredFromSection = extractSkills(sections.preferred).map((s) => s.canonical);
  const allSkills = extractSkills(text).map((s) => s.canonical);

  const requiredSet = new Set(requiredSkills);
  const preferredSet = new Set(preferredFromSection.filter((s) => !requiredSet.has(s)));

  // When a posting has no recognisable requirements heading, fall back to the
  // whole description rather than reporting zero required skills.
  if (requiredSet.size === 0 && allSkills.length > 0) {
    for (const skill of allSkills) {
      if (!preferredSet.has(skill)) requiredSet.add(skill);
    }
  }
  for (const skill of allSkills) {
    if (!requiredSet.has(skill)) preferredSet.add(skill);
  }

  const hardRequirements = buildHardRequirements({
    degree,
    clearance,
    experience,
    seniority,
    remoteType: job.remoteType,
    text,
  });

  return {
    roleFamilies,
    primaryRoleFamily: primaryRoleFamily(titleMatches),
    seniority: seniority.level,
    minYearsExperience: experience.min,
    maxYearsExperience: experience.max,
    degreeRequirement: degree.requirement,
    clearance: clearance.level,
    clearanceIsObtainable: clearance.isObtainable,
    requiresUsCitizenship: clearance.requiresUsCitizenship,
    requiredSkills: [...requiredSet],
    preferredSkills: [...preferredSet],
    allSkills,
    hardRequirements,
  };
}

const CERTIFICATION_RE =
  /\b(?:pmp|cissp|ccna|ccnp|aws\s+certified|azure\s+certified|comptia|security\+|itil|csm|safe\s+certified|salesforce\s+certified|professional\s+engineer\s+license|cpa)\b/i;

const ONSITE_MANDATE_RE =
  /\b(?:must\s+(?:be\s+)?(?:located|reside|live)\s+(?:in|within)|required\s+to\s+(?:be\s+)?(?:on[- ]?site|in\s+office)|relocation\s+(?:is\s+)?required|no\s+relocation\s+assistance\s+and\s+must\s+be\s+local|local\s+candidates\s+only)\b/i;

function buildHardRequirements(input: {
  degree: ReturnType<typeof detectDegreeRequirement>;
  clearance: ReturnType<typeof detectClearance>;
  experience: ReturnType<typeof detectExperienceYears>;
  seniority: ReturnType<typeof detectSeniority>;
  remoteType: NormalizedJob['remoteType'];
  text: string;
}): HardRequirement[] {
  const out: HardRequirement[] = [];
  const { degree, clearance, experience, seniority, text } = input;

  if (clearance.level !== 'none') {
    out.push({
      kind: 'clearance',
      label: clearance.isObtainable
        ? `${CLEARANCE_LABELS[clearance.level]} — sponsorship or ability to obtain accepted`
        : `Active ${CLEARANCE_LABELS[clearance.level]} clearance required`,
      evidence: clearance.evidence ?? '',
      isSoftened: clearance.isObtainable,
      severity: clearance.isObtainable ? 'minor' : 'blocking',
    });
  }

  if (clearance.requiresUsCitizenship) {
    out.push({
      kind: 'citizenship',
      label: 'US citizenship required',
      evidence: clearance.citizenshipEvidence ?? '',
      isSoftened: false,
      severity: 'minor',
    });
  }

  if (degree.requirement === 'required') {
    out.push({
      kind: 'degree',
      label: "Bachelor's degree required",
      evidence: degree.evidence ?? '',
      isSoftened: false,
      severity: 'major',
    });
  } else if (degree.requirement === 'advanced_required') {
    out.push({
      kind: 'advanced_degree',
      label: 'Advanced degree required',
      evidence: degree.evidence ?? '',
      isSoftened: false,
      severity: 'blocking',
    });
  } else if (degree.requirement === 'preferred') {
    out.push({
      kind: 'degree',
      label: "Bachelor's degree preferred",
      evidence: degree.evidence ?? '',
      isSoftened: true,
      severity: 'minor',
    });
  } else if (degree.requirement === 'or_equivalent_experience') {
    out.push({
      kind: 'degree',
      label: 'Degree or equivalent experience accepted',
      evidence: degree.evidence ?? '',
      isSoftened: true,
      severity: 'minor',
    });
  }

  if (experience.min !== null && experience.min >= 8) {
    out.push({
      kind: 'years_experience',
      label: `${experience.min}+ years of experience requested`,
      evidence: experience.evidence ?? '',
      isSoftened: false,
      severity: experience.min >= 12 ? 'blocking' : 'major',
    });
  } else if (experience.min !== null && experience.min >= 6) {
    out.push({
      kind: 'years_experience',
      label: `${experience.min}+ years of experience requested`,
      evidence: experience.evidence ?? '',
      isSoftened: false,
      severity: 'minor',
    });
  }

  if (seniority.level === 'principal' || seniority.level === 'director') {
    out.push({
      kind: 'seniority',
      label: `${seniority.level === 'director' ? 'Director-level' : 'Principal-level'} scope`,
      evidence: seniority.evidence ?? '',
      isSoftened: false,
      severity: 'blocking',
    });
  } else if (seniority.level === 'staff' || seniority.level === 'manager') {
    out.push({
      kind: 'seniority',
      label: seniority.level === 'manager' ? 'People-management role' : 'Staff-level scope',
      evidence: seniority.evidence ?? '',
      isSoftened: false,
      severity: 'major',
    });
  }

  const certification = CERTIFICATION_RE.exec(text);
  if (certification) {
    const sentence = sentenceAround(text, certification.index);
    const softened = /\b(?:preferred|a\s+plus|nice\s+to\s+have|bonus|desirable)\b/i.test(sentence);
    out.push({
      kind: 'certification',
      label: `Certification mentioned: ${certification[0]}`,
      evidence: sentence,
      isSoftened: softened,
      severity: softened ? 'minor' : 'major',
    });
  }

  const onsiteMandate = ONSITE_MANDATE_RE.exec(text);
  if (onsiteMandate) {
    out.push({
      kind: 'onsite',
      label: 'Mandatory onsite / local residency',
      evidence: sentenceAround(text, onsiteMandate.index),
      isSoftened: false,
      severity: 'major',
    });
  }

  return out;
}

function sentenceAround(text: string, index: number): string {
  const start = Math.max(0, text.lastIndexOf('.', index) + 1);
  const endDot = text.indexOf('.', index);
  const end = endDot === -1 ? Math.min(text.length, index + 200) : endDot + 1;
  return text.slice(start, end).trim().slice(0, 300);
}
