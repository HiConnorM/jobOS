import type {
  CandidateDossier,
  DimensionScore,
  JobAnalysis,
  JobMatch,
  MatchExplanation,
  MatchPenalty,
  MetroArea,
  NormalizedJob,
  ResumeVariant,
  ScoreDimension,
  ScoreWeights,
  SearchProfile,
} from '@jobos/shared';
import { DEFAULT_SCORE_WEIGHTS, SENIORITY_ORDER, tierForScore } from '@jobos/shared';
import {
  AI_AUTOMATION_SKILLS,
  BACKEND_ARCHITECTURE_SKILLS,
  skillWeight,
} from './taxonomy/skills.js';
import { findSatisfyingSkill } from './parsers/skills.js';
import { classifyTitle } from './parsers/roles.js';
import { ROLE_FAMILY_DEFINITIONS } from './taxonomy/titles.js';
import { recommendResumeVariant } from './resume-variant.js';

export interface ScoreContext {
  candidate: CandidateDossier;
  profile: SearchProfile | null;
  metros: MetroArea[];
  weights: ScoreWeights;
  /** Manual adjustment from user feedback, applied after penalties. */
  scoreAdjustment?: number;
  now?: Date;
}

type ScoreableJob = Pick<
  NormalizedJob,
  'title' | 'descriptionText' | 'remoteType' | 'locations' | 'salary' | 'postedAt'
> & { companyName?: string };

/**
 * Deterministic, explainable fit scoring.
 *
 * Every point is attributable to a named dimension, and every deduction to a
 * named penalty with the sentence that caused it. This is a hard requirement of
 * the product: an unexplained number gives no basis for deciding whether to
 * spend an hour on an application. No LLM is involved — the same job and
 * profile always produce the same score.
 */
export function scoreJob(
  job: ScoreableJob,
  analysis: JobAnalysis,
  context: ScoreContext,
): Omit<JobMatch, 'jobId'> {
  const weights = context.weights ?? DEFAULT_SCORE_WEIGHTS;
  const now = context.now ?? new Date();
  const candidateSkills = buildCandidateSkillSet(context.candidate);

  const dimensions: DimensionScore[] = [
    scoreRoleTitle(job, analysis, context, weights.roleTitle),
    ...scoreSkills(analysis, candidateSkills, weights),
    scoreExperience(analysis, context, weights.experience),
    scoreFocusArea(
      'backendArchitecture',
      analysis,
      candidateSkills,
      BACKEND_ARCHITECTURE_SKILLS,
      weights.backendArchitecture,
      'backend / architecture',
    ),
    scoreFocusArea(
      'aiAutomation',
      analysis,
      candidateSkills,
      AI_AUTOMATION_SKILLS,
      weights.aiAutomation,
      'AI / automation',
    ),
    scoreLocation(job, context, weights.location),
    scoreCompensation(job, context, weights.compensation),
    scoreRecency(job, now, weights.recency),
    scoreIndustryContext(job, analysis, candidateSkills, weights.industryContext),
  ];

  // Score over the dimensions this posting actually exercises. A backend role
  // with no AI content should be able to reach 100 on its merits rather than
  // being capped by a dimension it was never going to satisfy.
  const applicable = dimensions.filter((d) => d.applicable);
  const totalWeight = applicable.reduce((sum, d) => sum + d.weight, 0) || 100;
  const rawPoints = applicable.reduce((sum, d) => sum + d.points, 0);
  const baseScore = clamp(Math.round((rawPoints / totalWeight) * 100), 0, 100);

  const penalties = buildPenalties(job, analysis, context);
  const penaltyTotal = penalties.reduce((sum, p) => sum + p.points, 0);
  const adjustment = context.scoreAdjustment ?? 0;
  const score = clamp(Math.round(baseScore - penaltyTotal + adjustment), 0, 100);

  const { matched, missing } = partitionSkills(analysis, candidateSkills);
  const explanation = buildExplanation(
    job,
    analysis,
    dimensions,
    penalties,
    matched,
    missing,
    context,
  );

  return {
    score,
    baseScore,
    tier: tierForScore(score),
    dimensions,
    penalties,
    explanation,
    matchedSkills: matched,
    missingSkills: missing,
    recommendedResumeVariant: recommendResumeVariant(analysis, job.title),
    analysis,
    scoredAt: now.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Candidate skills
// ---------------------------------------------------------------------------

interface CandidateSkillSet {
  /** Skills the resume actually demonstrates. */
  demonstrated: Set<string>;
  /** Demonstrated plus familiar — the working set for "do they have it?". */
  known: Set<string>;
  /** Everything including mere exposure, scored at reduced credit. */
  all: Set<string>;
}

function buildCandidateSkillSet(candidate: CandidateDossier): CandidateSkillSet {
  const demonstrated = new Set<string>();
  const known = new Set<string>();
  const all = new Set<string>();
  for (const skill of candidate.skills) {
    all.add(skill.name);
    if (skill.confidence === 'demonstrated') {
      demonstrated.add(skill.name);
      known.add(skill.name);
    } else if (skill.confidence === 'familiar') {
      known.add(skill.name);
    }
  }
  return { demonstrated, known, all };
}

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------

function scoreRoleTitle(
  job: ScoreableJob,
  analysis: JobAnalysis,
  context: ScoreContext,
  weight: number,
): DimensionScore {
  const matches = classifyTitle(job.title);
  if (matches.length === 0) {
    return dimension(
      'roleTitle',
      0,
      weight,
      `"${job.title}" is outside the targeted role families`,
    );
  }

  const best = matches[0]!;
  let ratio = best.strength * best.affinity;

  // A family the user explicitly targets is worth full credit even if its
  // baseline affinity is lower.
  const targeted = context.profile?.roleFamilies ?? [];
  if (targeted.length > 0 && analysis.roleFamilies.some((f) => targeted.includes(f))) {
    ratio = Math.max(ratio, best.strength * 0.95);
  } else if (targeted.length > 0) {
    ratio *= 0.75;
  }

  const label =
    ROLE_FAMILY_DEFINITIONS.find((d) => d.family === best.family)?.family ?? best.family;
  return dimension(
    'roleTitle',
    clamp(ratio, 0, 1),
    weight,
    `Matches ${label.replace(/_/g, ' ')} via "${best.matchedPhrase}"`,
  );
}

function scoreSkills(
  analysis: JobAnalysis,
  candidateSkills: CandidateSkillSet,
  weights: ScoreWeights,
): DimensionScore[] {
  const required = scoreSkillGroup(analysis.requiredSkills, candidateSkills);
  const preferred = scoreSkillGroup(analysis.preferredSkills, candidateSkills);

  return [
    dimension(
      'requiredSkills',
      required.ratio,
      weights.requiredSkills,
      analysis.requiredSkills.length === 0
        ? 'No specific required skills detected'
        : `${required.hitCount} of ${analysis.requiredSkills.length} required skills matched`,
    ),
    dimension(
      'preferredSkills',
      preferred.ratio,
      weights.preferredSkills,
      analysis.preferredSkills.length === 0
        ? 'No preferred skills detected'
        : `${preferred.hitCount} of ${analysis.preferredSkills.length} preferred skills matched`,
    ),
  ];
}

/**
 * Weighted overlap between a skill list and the candidate.
 *
 * Credit is graded rather than binary: a demonstrated skill scores in full, a
 * related one at 70%, and mere exposure at 40%. Flat matching would treat
 * "listed AWS once" and "shipped production Node services" as identical.
 */
function scoreSkillGroup(
  skills: string[],
  candidateSkills: CandidateSkillSet,
): { ratio: number; hitCount: number } {
  if (skills.length === 0) {
    // Nothing asked for is neutral, not a failure — score the midpoint so a
    // vague posting neither gains nor loses against a specific one.
    return { ratio: 0.5, hitCount: 0 };
  }

  let earned = 0;
  let possible = 0;
  let hitCount = 0;

  for (const skill of skills) {
    const w = skillWeight(skill);
    possible += w;
    if (candidateSkills.demonstrated.has(skill)) {
      earned += w;
      hitCount++;
      continue;
    }
    if (candidateSkills.known.has(skill)) {
      earned += w * 0.85;
      hitCount++;
      continue;
    }
    if (candidateSkills.all.has(skill)) {
      earned += w * 0.4;
      hitCount++;
      continue;
    }
    const satisfying = findSatisfyingSkill(skill, candidateSkills.known);
    if (satisfying) {
      earned += w * 0.7;
      hitCount++;
    }
  }

  return { ratio: possible === 0 ? 0.5 : clamp(earned / possible, 0, 1), hitCount };
}

function scoreExperience(
  analysis: JobAnalysis,
  context: ScoreContext,
  weight: number,
): DimensionScore {
  const candidateYears = context.candidate.profile.yearsExperience;
  const required = analysis.minYearsExperience;

  if (required === null) {
    // Unstated years: fall back to seniority alignment rather than assuming.
    const ratio = seniorityFit(analysis, context);
    return dimension(
      'experience',
      ratio,
      weight,
      `No explicit years requirement; judged on ${analysis.seniority} seniority`,
    );
  }

  if (candidateYears === null) {
    return dimension(
      'experience',
      0.5,
      weight,
      `${required}+ years requested; candidate years unknown`,
    );
  }

  let ratio: number;
  if (candidateYears >= required) {
    ratio = 1;
  } else {
    const gap = required - candidateYears;
    // A one-year gap is routinely ignored by employers; a five-year gap is not.
    ratio = clamp(1 - gap * 0.18, 0, 1);
  }

  ratio = ratio * 0.7 + seniorityFit(analysis, context) * 0.3;
  return dimension(
    'experience',
    clamp(ratio, 0, 1),
    weight,
    candidateYears >= required
      ? `${candidateYears} years meets the ${required}+ year requirement`
      : `${candidateYears} years against a ${required}+ year requirement`,
  );
}

/** How well the posting's level lines up with what the candidate can support. */
function seniorityFit(analysis: JobAnalysis, context: ScoreContext): number {
  const jobRank = SENIORITY_ORDER[analysis.seniority];
  const maxSeniority = context.profile?.maxSeniority ?? null;
  const candidateRank = maxSeniority ? SENIORITY_ORDER[maxSeniority] : SENIORITY_ORDER.senior;

  if (jobRank <= candidateRank) {
    // Roles well below the candidate's level are a weaker fit too.
    const under = candidateRank - jobRank;
    return under <= 1 ? 1 : clamp(1 - (under - 1) * 0.15, 0.4, 1);
  }
  return clamp(1 - (jobRank - candidateRank) * 0.3, 0, 1);
}

/** Shared shape for the backend and AI focus dimensions. */
function scoreFocusArea(
  key: ScoreDimension,
  analysis: JobAnalysis,
  candidateSkills: CandidateSkillSet,
  focusSet: Set<string>,
  weight: number,
  label: string,
): DimensionScore {
  const jobFocus = analysis.allSkills.filter((s) => focusSet.has(s));
  if (jobFocus.length === 0) {
    return dimension(key, 0, weight, `Posting has no ${label} content — not scored`, false);
  }

  let earned = 0;
  let possible = 0;
  for (const skill of jobFocus) {
    const w = skillWeight(skill);
    possible += w;
    if (candidateSkills.demonstrated.has(skill)) earned += w;
    else if (candidateSkills.known.has(skill)) earned += w * 0.85;
    else if (candidateSkills.all.has(skill)) earned += w * 0.4;
    else if (findSatisfyingSkill(skill, candidateSkills.known)) earned += w * 0.7;
  }

  const overlap = possible === 0 ? 0 : earned / possible;
  // Density: how central this focus is to the posting overall.
  const density = clamp(jobFocus.length / Math.max(6, analysis.allSkills.length * 0.4), 0, 1);
  const ratio = overlap * (0.6 + density * 0.4);

  return dimension(
    key,
    clamp(ratio, 0, 1),
    weight,
    `${jobFocus.length} ${label} signals; ${Math.round(overlap * 100)}% covered by the profile`,
  );
}

function scoreLocation(job: ScoreableJob, context: ScoreContext, weight: number): DimensionScore {
  const profile = context.profile;
  const preference = profile?.remotePreference ?? 'remote_preferred';
  const wantedMetros = new Set(profile?.metroIds ?? context.metros.map((m) => m.id));
  const includeRemote = profile?.includeRemoteUs ?? true;

  const metroHit = job.locations.find((l) => l.metroId && wantedMetros.has(l.metroId));
  const usRemote =
    job.remoteType === 'remote' &&
    (job.locations.length === 0 || job.locations.some((l) => l.country !== 'non-US'));
  const foreignOnly =
    job.locations.length > 0 && job.locations.every((l) => l.country === 'non-US');

  if (foreignOnly) {
    return dimension('location', 0, weight, 'Located outside the US');
  }

  if (usRemote && includeRemote) {
    const ratio = preference === 'onsite_preferred' ? 0.6 : 1;
    return dimension('location', ratio, weight, 'US-remote, matching the remote target');
  }

  if (metroHit) {
    const metro = context.metros.find((m) => m.id === metroHit.metroId);
    const ratio = preference === 'remote_only' ? 0.35 : job.remoteType === 'hybrid' ? 0.9 : 0.85;
    return dimension(
      'location',
      ratio,
      weight,
      `In target metro ${metro?.name ?? metroHit.metroId} (${job.remoteType})`,
    );
  }

  if (job.remoteType === 'remote') {
    return dimension('location', includeRemote ? 0.8 : 0.3, weight, 'Remote, region unspecified');
  }

  if (job.remoteType === 'unknown') {
    return dimension('location', 0.4, weight, 'Work arrangement not stated');
  }

  return dimension(
    'location',
    0.15,
    weight,
    `${job.remoteType === 'hybrid' ? 'Hybrid' : 'Onsite'} outside the target metros`,
  );
}

function scoreCompensation(
  job: ScoreableJob,
  context: ScoreContext,
  weight: number,
): DimensionScore {
  const minSalary = context.profile?.minSalary ?? null;
  const preferred = context.profile?.preferredSalary ?? null;
  const ignoreUnknown = context.profile?.ignoreUnknownSalary ?? true;

  const annualMax = job.salary?.annualMax ?? job.salary?.annualMin ?? null;
  if (annualMax === null) {
    // A missing salary must never sink a job — most good postings omit it.
    return dimension(
      'compensation',
      ignoreUnknown ? 0.6 : 0.4,
      weight,
      'No published compensation',
    );
  }

  // A foreign-currency figure cannot be compared to a dollar target, and
  // treating it as dollars ranks overseas jobs far too high. It is shown to the
  // user as published, but scored as if unknown.
  const currency = job.salary?.currency ?? 'USD';
  if (currency !== 'USD') {
    return dimension(
      'compensation',
      ignoreUnknown ? 0.6 : 0.4,
      weight,
      `Published in ${currency} — not comparable to a USD target`,
    );
  }

  const target = preferred ?? minSalary;
  if (target === null) {
    return dimension('compensation', 0.8, weight, 'Compensation published; no target configured');
  }

  if (annualMax >= target) {
    return dimension(
      'compensation',
      1,
      weight,
      `Top of range meets the $${target.toLocaleString()} target`,
    );
  }
  if (minSalary !== null && annualMax < minSalary) {
    const shortfall = (minSalary - annualMax) / minSalary;
    return dimension(
      'compensation',
      clamp(0.4 - shortfall, 0, 0.4),
      weight,
      `Below the $${minSalary.toLocaleString()} minimum`,
    );
  }
  const ratio = clamp(annualMax / target, 0, 1);
  return dimension('compensation', ratio * 0.9, weight, `Range tops out near the target`);
}

function scoreRecency(job: ScoreableJob, now: Date, weight: number): DimensionScore {
  if (!job.postedAt) {
    return dimension('recency', 0.5, weight, 'Posting date unknown');
  }
  const posted = new Date(job.postedAt);
  if (Number.isNaN(posted.getTime())) {
    return dimension('recency', 0.5, weight, 'Posting date unreadable');
  }
  const days = Math.max(0, (now.getTime() - posted.getTime()) / 86_400_000);
  let ratio: number;
  if (days <= 3) ratio = 1;
  else if (days <= 7) ratio = 0.92;
  else if (days <= 14) ratio = 0.8;
  else if (days <= 30) ratio = 0.62;
  else if (days <= 60) ratio = 0.4;
  else if (days <= 90) ratio = 0.22;
  else ratio = 0.1;
  return dimension(
    'recency',
    ratio,
    weight,
    `Posted ${Math.round(days)} day${Math.round(days) === 1 ? '' : 's'} ago`,
  );
}

const FAVOURED_CONTEXT =
  /\b(?:small\s+team|startup|early\s+stage|series\s+[abc]|scale[- ]?up|greenfield|from\s+scratch|0\s*(?:->|to|→)\s*1|end[- ]to[- ]end\s+ownership|generalist|wear\s+many\s+hats|autonomy|high\s+ownership|internal\s+tools?|b2b\s+saas|platform\s+team)\b/i;

const UNFAVOURED_CONTEXT =
  /\b(?:highly\s+regulated\s+environment|extensive\s+compliance|fortune\s+50\s+enterprise\s+process|waterfall|maintenance\s+of\s+legacy\s+mainframe|cobol|as\/400)\b/i;

function scoreIndustryContext(
  job: ScoreableJob,
  analysis: JobAnalysis,
  candidateSkills: CandidateSkillSet,
  weight: number,
): DimensionScore {
  const head = job.descriptionText.slice(0, 6000);
  let ratio = 0.55;
  const notes: string[] = [];

  if (FAVOURED_CONTEXT.test(head)) {
    ratio += 0.3;
    notes.push('generalist / ownership-heavy context');
  }
  if (UNFAVOURED_CONTEXT.test(head)) {
    ratio -= 0.25;
    notes.push('legacy or heavily regulated context');
  }

  // Breadth of stack overlap is itself a context signal: a posting whose whole
  // stack the candidate already works in is a better cultural-technical fit.
  const overlap = analysis.allSkills.filter((s) => candidateSkills.known.has(s)).length;
  const coverage = analysis.allSkills.length === 0 ? 0 : overlap / analysis.allSkills.length;
  ratio += coverage * 0.25;
  if (coverage > 0.5) notes.push('stack largely overlaps the profile');

  return dimension(
    'industryContext',
    clamp(ratio, 0, 1),
    weight,
    notes.length > 0 ? notes.join('; ') : 'Neutral context fit',
  );
}

function dimension(
  dim: ScoreDimension,
  ratio: number,
  weight: number,
  detail: string,
  applicable = true,
): DimensionScore {
  const clamped = clamp(ratio, 0, 1);
  return {
    dimension: dim,
    ratio: clamped,
    points: Math.round(clamped * weight * 100) / 100,
    weight,
    detail,
    applicable,
  };
}

// ---------------------------------------------------------------------------
// Penalties
// ---------------------------------------------------------------------------

/**
 * Penalties are subtracted from the normalised base score, so their magnitudes
 * are directly in "points out of 100". They exist for gates that a weighted
 * average would otherwise wash out: a job needing an active TS/SCI is not 8%
 * worse than one that does not, it is essentially unavailable.
 */
/**
 * Thresholds for judging that a description was not understood.
 *
 * A short posting legitimately says little. A long one that yields almost no
 * recognisable requirement is a parsing failure, not a simple job.
 */
const UNREADABLE_DESCRIPTION_CHARS = 1500;
const MIN_RECOGNISED_SKILLS = 3;
const UNREADABLE_PENALTY = 18;

function buildPenalties(
  job: ScoreableJob,
  analysis: JobAnalysis,
  context: ScoreContext,
): MatchPenalty[] {
  const penalties: MatchPenalty[] = [];
  const candidate = context.candidate.profile;

  /*
   * A posting whose requirements could not be read scores as though it asked
   * for almost nothing, and "nothing to miss" reads as a perfect match. A long
   * description yielding two recognised skills is not an easy job — it is a job
   * in a vocabulary the matcher does not know, and left alone those float to
   * the very top of the queue while genuinely good matches sit below them.
   *
   * The honest response is neither to guess nor to hide it: deduct, and say so.
   */
  const described = job.descriptionText?.length ?? 0;
  if (
    described >= UNREADABLE_DESCRIPTION_CHARS &&
    analysis.allSkills.length < MIN_RECOGNISED_SKILLS
  ) {
    penalties.push({
      code: 'requirements_unreadable',
      label: 'Requirements could not be read',
      points: UNREADABLE_PENALTY,
      evidence: `Only ${analysis.allSkills.length} recognisable skill${
        analysis.allSkills.length === 1 ? '' : 's'
      } found in a ${described}-character description, so this score rests on title and logistics rather than on what the role actually needs.`,
    });
  }

  if (analysis.clearance !== 'none' && !candidate.hasSecurityClearance) {
    if (analysis.clearanceIsObtainable) {
      penalties.push({
        code: 'clearance_obtainable',
        label: 'Clearance needed, but sponsorship or ability to obtain is accepted',
        points: 6,
        evidence: evidenceFor(analysis, 'clearance'),
      });
    } else {
      const severe = analysis.clearance === 'ts_sci' || analysis.clearance === 'top_secret';
      penalties.push({
        code: 'clearance_required',
        label: `Active ${analysis.clearance.replace(/_/g, ' ')} clearance required`,
        points: severe ? 45 : 32,
        evidence: evidenceFor(analysis, 'clearance'),
      });
    }
  }

  if (analysis.degreeRequirement === 'required' && !candidate.hasCompletedBachelors) {
    penalties.push({
      code: 'degree_required',
      label: "Bachelor's degree required and not held",
      points: 12,
      evidence: evidenceFor(analysis, 'degree'),
    });
  } else if (analysis.degreeRequirement === 'advanced_required' && !candidate.hasCompletedMasters) {
    penalties.push({
      code: 'advanced_degree_required',
      label: 'Advanced degree required and not held',
      points: 30,
      evidence: evidenceFor(analysis, 'advanced_degree'),
    });
  }

  const years = analysis.minYearsExperience;
  const candidateYears = candidate.yearsExperience;
  if (years !== null && candidateYears !== null && years > candidateYears) {
    const gap = years - candidateYears;
    if (gap >= 7) {
      penalties.push({
        code: 'experience_far_gap',
        label: `${years}+ years requested, ${gap} years beyond the profile`,
        points: 28,
        evidence: evidenceFor(analysis, 'years_experience'),
      });
    } else if (gap >= 4) {
      penalties.push({
        code: 'experience_gap',
        label: `${years}+ years requested, ${gap} years beyond the profile`,
        points: 14,
        evidence: evidenceFor(analysis, 'years_experience'),
      });
    }
  }

  if (analysis.seniority === 'principal' || analysis.seniority === 'director') {
    penalties.push({
      code: 'seniority_far_above',
      label: `${analysis.seniority === 'director' ? 'Director' : 'Principal'}-level scope`,
      points: 25,
      evidence: evidenceFor(analysis, 'seniority'),
    });
  } else if (analysis.seniority === 'manager') {
    penalties.push({
      code: 'people_management',
      label: 'Primarily a people-management role',
      points: 15,
      evidence: evidenceFor(analysis, 'seniority'),
    });
  } else if (analysis.seniority === 'staff') {
    penalties.push({
      code: 'staff_scope',
      label: 'Staff-level scope',
      points: 8,
      evidence: evidenceFor(analysis, 'seniority'),
    });
  }

  const onsiteMandate = analysis.hardRequirements.find((r) => r.kind === 'onsite');
  if (onsiteMandate) {
    const wanted = new Set(context.profile?.metroIds ?? context.metros.map((m) => m.id));
    const inTargetMetro = job.locations.some((l) => l.metroId && wanted.has(l.metroId));
    if (!inTargetMetro) {
      penalties.push({
        code: 'onsite_outside_targets',
        label: 'Requires onsite presence outside the target metros',
        points: 18,
        evidence: onsiteMandate.evidence,
      });
    }
  }

  // A posting located entirely outside the US is not a weak match — it is one
  // the candidate cannot take. The location dimension is worth 5 points, which
  // is nowhere near enough on its own; without this penalty, overseas roles
  // dominate the top of the queue.
  const hasLocations = job.locations.length > 0;
  const allForeign = hasLocations && job.locations.every((l) => l.country === 'non-US');
  if (allForeign) {
    penalties.push({
      code: 'outside_us',
      label: 'Located outside the US',
      points: 35,
      evidence: job.locations
        .map((l) => l.raw)
        .slice(0, 3)
        .join('; '),
    });
  }

  const excluded = context.profile?.excludedTerms ?? [];
  if (excluded.length > 0) {
    const haystack = `${job.title} ${job.descriptionText.slice(0, 4000)}`.toLowerCase();
    const hit = excluded.find(
      (term) => term.trim().length > 0 && haystack.includes(term.toLowerCase()),
    );
    if (hit) {
      penalties.push({
        code: 'excluded_term',
        label: `Contains excluded term "${hit}"`,
        points: 25,
        evidence: `Search profile excludes "${hit}"`,
      });
    }
  }

  const excludedCompanies = context.profile?.excludedCompanies ?? [];
  if (
    job.companyName &&
    excludedCompanies.some((c) => c.toLowerCase() === job.companyName!.toLowerCase())
  ) {
    penalties.push({
      code: 'excluded_company',
      label: `${job.companyName} is on the exclusion list`,
      points: 40,
      evidence: 'Company excluded in the search profile',
    });
  }

  const minSalary = context.profile?.minSalary ?? null;
  const annualMax = job.salary?.annualMax ?? job.salary?.annualMin ?? null;
  if (minSalary !== null && annualMax !== null && annualMax < minSalary * 0.7) {
    penalties.push({
      code: 'salary_far_below',
      label: `Published range tops out well below the $${minSalary.toLocaleString()} minimum`,
      points: 12,
      evidence: job.salary?.raw ?? '',
    });
  }

  return penalties;
}

function evidenceFor(analysis: JobAnalysis, kind: string): string {
  return analysis.hardRequirements.find((r) => r.kind === kind)?.evidence ?? '';
}

// ---------------------------------------------------------------------------
// Explanation
// ---------------------------------------------------------------------------

function partitionSkills(
  analysis: JobAnalysis,
  candidateSkills: CandidateSkillSet,
): { matched: string[]; missing: string[] } {
  const matched: string[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();

  for (const skill of [...analysis.requiredSkills, ...analysis.preferredSkills]) {
    if (seen.has(skill)) continue;
    seen.add(skill);
    if (candidateSkills.known.has(skill) || candidateSkills.all.has(skill)) matched.push(skill);
    else if (findSatisfyingSkill(skill, candidateSkills.known)) matched.push(skill);
    else missing.push(skill);
  }

  return { matched, missing };
}

function buildExplanation(
  job: ScoreableJob,
  analysis: JobAnalysis,
  dimensions: DimensionScore[],
  penalties: MatchPenalty[],
  matched: string[],
  missing: string[],
  context: ScoreContext,
): MatchExplanation {
  const candidateSkills = buildCandidateSkillSet(context.candidate);
  const strengths: string[] = [];
  const partials: string[] = [];
  const risks: string[] = [];

  // Strongest matched skills first, weighted by how much they matter.
  const rankedMatches = [...matched].sort((a, b) => skillWeight(b) - skillWeight(a));
  for (const skill of rankedMatches) {
    if (candidateSkills.demonstrated.has(skill)) {
      if (strengths.length < 10) strengths.push(skill);
    } else if (candidateSkills.all.has(skill)) {
      if (partials.length < 8) partials.push(`${skill} (exposure only)`);
    } else {
      const satisfying = findSatisfyingSkill(skill, candidateSkills.known);
      if (satisfying && partials.length < 8) {
        partials.push(`${skill} (via ${satisfying.skill})`);
      }
    }
  }

  const roleDim = dimensions.find((d) => d.dimension === 'roleTitle');
  if (roleDim && roleDim.ratio >= 0.75) strengths.unshift(roleDim.detail);

  const locationDim = dimensions.find((d) => d.dimension === 'location');
  if (locationDim && locationDim.ratio >= 0.85) strengths.push(locationDim.detail);
  else if (locationDim && locationDim.ratio <= 0.3) risks.push(locationDim.detail);

  if (job.salary?.annualMax) {
    const compDim = dimensions.find((d) => d.dimension === 'compensation');
    if (compDim && compDim.ratio >= 0.9) strengths.push(compDim.detail);
    else if (compDim && compDim.ratio <= 0.4) risks.push(compDim.detail);
  }

  // Missing skills, most consequential first, capped so the list stays readable.
  const rankedMissing = [...missing].sort((a, b) => skillWeight(b) - skillWeight(a));
  for (const skill of rankedMissing.slice(0, 6)) {
    partials.push(`${skill} not demonstrated`);
  }

  for (const penalty of penalties) {
    risks.push(penalty.label);
  }

  for (const requirement of analysis.hardRequirements) {
    if (requirement.severity === 'minor' && requirement.isSoftened) continue;
    const already = risks.some((r) =>
      r.toLowerCase().includes(requirement.label.toLowerCase().slice(0, 20)),
    );
    if (!already && risks.length < 10) risks.push(requirement.label);
  }

  if (analysis.minYearsExperience !== null && risks.length < 10) {
    const stated = `${analysis.minYearsExperience}+ years preferred`;
    if (!risks.some((r) => r.includes('years'))) risks.push(stated);
  }

  if (strengths.length === 0) {
    strengths.push(
      analysis.allSkills.length === 0
        ? 'No recognisable technology signals in the posting'
        : 'No demonstrated skill overlap detected',
    );
  }
  if (risks.length === 0) risks.push('No blocking requirements detected');

  return {
    strengths: dedupe(strengths).slice(0, 12),
    partials: dedupe(partials).slice(0, 10),
    risks: dedupe(risks).slice(0, 10),
  };
}

function dedupe(items: string[]): string[] {
  return [...new Set(items.map((i) => i.trim()).filter(Boolean))];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export type { ResumeVariant };
