import type { ResumeVariant } from './candidate.js';

/**
 * The role families JobOS recognises. Matching works off this taxonomy rather
 * than exact title strings, so "Backend Software Engineer II" and "Sr. Server
 * Engineer" both resolve to the same family.
 */
export type RoleFamily =
  | 'software_engineer'
  | 'backend_engineer'
  | 'fullstack_engineer'
  | 'frontend_engineer'
  | 'product_engineer'
  | 'application_developer'
  | 'platform_engineer'
  | 'internal_tools_engineer'
  | 'ai_automation_engineer'
  | 'applied_ai_engineer'
  | 'automation_engineer'
  | 'integration_engineer'
  | 'implementation_engineer'
  | 'solutions_engineer'
  | 'business_systems_engineer'
  | 'enterprise_applications_engineer'
  | 'technical_project_manager'
  | 'technical_program_manager'
  | 'erp_engineer'
  | 'devops_engineer'
  | 'cloud_engineer'
  | 'systems_engineer'
  | 'data_engineer'
  | 'security_engineer'
  | 'qa_engineer'
  | 'mobile_engineer'
  | 'engineering_manager'
  | 'other';

export const ROLE_FAMILY_LABELS: Record<RoleFamily, string> = {
  software_engineer: 'Software Engineer',
  backend_engineer: 'Backend Engineer',
  fullstack_engineer: 'Full Stack Engineer',
  frontend_engineer: 'Frontend Engineer',
  product_engineer: 'Product Engineer',
  application_developer: 'Application Developer',
  platform_engineer: 'Platform Engineer',
  internal_tools_engineer: 'Internal Tools Engineer',
  ai_automation_engineer: 'AI Automation Engineer',
  applied_ai_engineer: 'Applied AI Engineer',
  automation_engineer: 'Automation Engineer',
  integration_engineer: 'Integration Engineer',
  implementation_engineer: 'Implementation Engineer',
  solutions_engineer: 'Solutions Engineer',
  business_systems_engineer: 'Business Systems Engineer',
  enterprise_applications_engineer: 'Enterprise Applications Engineer',
  technical_project_manager: 'Technical Project Manager',
  technical_program_manager: 'Technical Program Manager',
  erp_engineer: 'ERP Engineer',
  devops_engineer: 'DevOps Engineer',
  cloud_engineer: 'Cloud Engineer',
  systems_engineer: 'Systems Engineer',
  data_engineer: 'Data Engineer',
  security_engineer: 'Security Engineer',
  qa_engineer: 'QA Engineer',
  mobile_engineer: 'Mobile Engineer',
  engineering_manager: 'Engineering Manager',
  other: 'Other',
};

export type Seniority =
  | 'entry'
  | 'junior'
  | 'mid'
  | 'senior'
  | 'lead'
  | 'staff'
  | 'principal'
  | 'manager'
  | 'director'
  | 'unknown';

export const SENIORITY_ORDER: Record<Seniority, number> = {
  entry: 0,
  junior: 1,
  mid: 2,
  senior: 3,
  lead: 4,
  staff: 5,
  principal: 6,
  manager: 5,
  director: 7,
  unknown: 2,
};

export const SENIORITY_LABELS: Record<Seniority, string> = {
  entry: 'Entry',
  junior: 'Junior',
  mid: 'Mid',
  senior: 'Senior',
  lead: 'Lead',
  staff: 'Staff',
  principal: 'Principal',
  manager: 'Manager',
  director: 'Director',
  unknown: 'Unspecified',
};

/**
 * A degree mention is not automatically disqualifying. These three states are
 * scored very differently, which is the whole point of separating them.
 */
export type DegreeRequirement =
  'none' | 'preferred' | 'or_equivalent_experience' | 'required' | 'advanced_required';

export type ClearanceLevel =
  'none' | 'public_trust' | 'secret' | 'top_secret' | 'ts_sci' | 'unspecified';

export interface HardRequirement {
  kind:
    | 'clearance'
    | 'citizenship'
    | 'degree'
    | 'advanced_degree'
    | 'years_experience'
    | 'certification'
    | 'onsite'
    | 'license'
    | 'seniority';
  label: string;
  /** The sentence the detector matched, so the user can judge it themselves. */
  evidence: string;
  /** True when the posting itself softens the requirement. */
  isSoftened: boolean;
  severity: 'blocking' | 'major' | 'minor';
}

export interface JobAnalysis {
  roleFamilies: RoleFamily[];
  primaryRoleFamily: RoleFamily;
  seniority: Seniority;
  minYearsExperience: number | null;
  maxYearsExperience: number | null;
  degreeRequirement: DegreeRequirement;
  clearance: ClearanceLevel;
  clearanceIsObtainable: boolean;
  requiresUsCitizenship: boolean;
  requiredSkills: string[];
  preferredSkills: string[];
  allSkills: string[];
  hardRequirements: HardRequirement[];
}

export type MatchTier = 'excellent' | 'strong' | 'possible' | 'deprioritized';

export const MATCH_TIER_LABELS: Record<MatchTier, string> = {
  excellent: 'Excellent Match',
  strong: 'Strong Match',
  possible: 'Possible Match',
  deprioritized: 'Deprioritized',
};

export const MATCH_TIER_THRESHOLDS = {
  excellent: 85,
  strong: 70,
  possible: 55,
} as const;

export function tierForScore(score: number): MatchTier {
  if (score >= MATCH_TIER_THRESHOLDS.excellent) return 'excellent';
  if (score >= MATCH_TIER_THRESHOLDS.strong) return 'strong';
  if (score >= MATCH_TIER_THRESHOLDS.possible) return 'possible';
  return 'deprioritized';
}

/** The ten scored dimensions. Keys line up with {@link ScoreWeights}. */
export type ScoreDimension =
  | 'roleTitle'
  | 'requiredSkills'
  | 'preferredSkills'
  | 'experience'
  | 'backendArchitecture'
  | 'aiAutomation'
  | 'location'
  | 'compensation'
  | 'recency'
  | 'industryContext';

export type ScoreWeights = Record<ScoreDimension, number>;

export const DEFAULT_SCORE_WEIGHTS: ScoreWeights = {
  roleTitle: 15,
  requiredSkills: 20,
  preferredSkills: 10,
  experience: 15,
  backendArchitecture: 10,
  aiAutomation: 10,
  location: 5,
  compensation: 5,
  recency: 5,
  industryContext: 5,
};

export const SCORE_DIMENSION_LABELS: Record<ScoreDimension, string> = {
  roleTitle: 'Role / title similarity',
  requiredSkills: 'Required skill overlap',
  preferredSkills: 'Preferred skill overlap',
  experience: 'Experience & responsibility',
  backendArchitecture: 'Backend / system architecture',
  aiAutomation: 'AI & automation relevance',
  location: 'Location & work arrangement',
  compensation: 'Compensation',
  recency: 'Recency',
  industryContext: 'Industry & context fit',
};

export interface DimensionScore {
  dimension: ScoreDimension;
  /** 0..1 before weighting. */
  ratio: number;
  /** ratio * weight, i.e. the points contributed. */
  points: number;
  weight: number;
  detail: string;
  /**
   * False when the posting gives this dimension nothing to measure — for
   * example a backend role with no AI content. Inapplicable dimensions are
   * excluded from the score denominator rather than counted as a failure, so a
   * job is judged on what it actually asks for.
   */
  applicable: boolean;
}

export interface MatchPenalty {
  code: string;
  label: string;
  points: number;
  evidence: string;
}

/**
 * A score is never shown without these. `strengths` and `risks` are guaranteed
 * non-empty wherever the data allows it, because an unexplained number is
 * useless for deciding whether to apply.
 */
export interface MatchExplanation {
  strengths: string[];
  partials: string[];
  risks: string[];
}

export interface JobMatch {
  jobId: number;
  score: number;
  /** Score before penalties, useful for understanding what a fix would be worth. */
  baseScore: number;
  tier: MatchTier;
  dimensions: DimensionScore[];
  penalties: MatchPenalty[];
  explanation: MatchExplanation;
  matchedSkills: string[];
  missingSkills: string[];
  recommendedResumeVariant: ResumeVariant;
  analysis: JobAnalysis;
  scoredAt: string;
}
