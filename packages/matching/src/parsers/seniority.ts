import type { Seniority } from '@jobos/shared';

interface SeniorityPattern {
  level: Seniority;
  re: RegExp;
}

/** Ordered most-specific first: "senior staff" must not match plain "senior". */
const TITLE_PATTERNS: SeniorityPattern[] = [
  { level: 'director', re: /\b(?:director|vp|vice\s+president|head\s+of|chief)\b/i },
  {
    level: 'principal',
    re: /\b(?:principal|distinguished|fellow|architect\s+iv|senior\s+staff)\b/i,
  },
  { level: 'staff', re: /\bstaff\b/i },
  { level: 'manager', re: /\b(?:manager|management)\b/i },
  { level: 'lead', re: /\b(?:lead|leader|tech\s+lead|team\s+lead|iv|4)\b/i },
  { level: 'senior', re: /\b(?:senior|sr\.?|snr|iii|3)\b/i },
  { level: 'mid', re: /\b(?:mid[- ]level|intermediate|ii|2)\b/i },
  { level: 'junior', re: /\b(?:junior|jr\.?|associate|entry[- ]level|i|1)\b/i },
  { level: 'entry', re: /\b(?:intern|graduate|new\s+grad|entry|trainee|apprentice)\b/i },
];

const LEADERSHIP_SIGNALS =
  /\b(?:mentor(?:ing|ship)?|lead\s+a\s+team|manage\s+a\s+team|direct\s+reports|people\s+management|set\s+technical\s+direction|drive\s+architecture|org[- ]wide|company[- ]wide\s+standards|define\s+the\s+technical\s+strategy|influence\s+across\s+teams)\b/i;

const ARCHITECTURE_OWNERSHIP =
  /\b(?:own\s+the\s+architecture|architectural\s+decisions|design\s+systems?\s+from\s+scratch|technical\s+roadmap|system\s+design\s+ownership|greenfield)\b/i;

export interface SeniorityDetection {
  level: Seniority;
  evidence: string | null;
  hasLeadershipExpectation: boolean;
  hasArchitectureOwnership: boolean;
}

/**
 * Infer a posting's seniority from the title first, then the responsibilities.
 *
 * The title is the strongest signal but is often absent or inflated, so years
 * required and leadership language act as corroboration. A "Senior" title with
 * 3 years required is really a mid-level role, and a level-less title asking
 * for 10 years and org-wide influence is really staff.
 */
export function detectSeniority(
  title: string,
  descriptionText: string,
  minYears: number | null,
): SeniorityDetection {
  const titleLevel = levelFromTitle(title);
  const head = descriptionText.slice(0, 6000);
  const hasLeadership = LEADERSHIP_SIGNALS.test(head);
  const hasArchitecture = ARCHITECTURE_OWNERSHIP.test(head);

  let level: Seniority = titleLevel ?? 'unknown';
  let evidence: string | null = titleLevel ? `Title: "${title.trim()}"` : null;

  if (minYears !== null) {
    const fromYears = levelFromYears(minYears);
    if (titleLevel === null) {
      level = fromYears;
      evidence = `${minYears}+ years required`;
    } else if (rankOf(fromYears) > rankOf(titleLevel) + 1) {
      // Years demand far more than the title implies — trust the years.
      level = fromYears;
      evidence = `Title says "${titleLevel}" but ${minYears}+ years are required`;
    }
  }

  if (level === 'unknown' && (hasLeadership || hasArchitecture)) {
    level = 'senior';
    evidence = 'Responsibilities imply senior-level ownership';
  }

  return {
    level,
    evidence,
    hasLeadershipExpectation: hasLeadership,
    hasArchitectureOwnership: hasArchitecture,
  };
}

function levelFromTitle(title: string): Seniority | null {
  // Match against the title only; roman numerals and digits are too common in
  // prose to be trustworthy anywhere else.
  const normalized = ` ${title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')} `;
  for (const { level, re } of TITLE_PATTERNS) {
    if (re.test(normalized)) return level;
  }
  return null;
}

function levelFromYears(years: number): Seniority {
  if (years <= 1) return 'entry';
  if (years <= 2) return 'junior';
  if (years <= 4) return 'mid';
  if (years <= 7) return 'senior';
  if (years <= 10) return 'lead';
  return 'staff';
}

function rankOf(level: Seniority): number {
  const order: Record<Seniority, number> = {
    entry: 0,
    junior: 1,
    mid: 2,
    senior: 3,
    lead: 4,
    manager: 4,
    staff: 5,
    principal: 6,
    director: 7,
    unknown: 2,
  };
  return order[level];
}
