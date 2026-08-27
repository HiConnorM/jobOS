/**
 * Where a fact about the candidate came from. JobOS never asserts anything the
 * candidate has not actually supplied, so provenance is tracked on every fact.
 */
export type FactSource = 'resume' | 'manual' | 'derived';

export type SkillCategory =
  | 'language'
  | 'backend'
  | 'frontend'
  | 'database'
  | 'infrastructure'
  | 'cloud'
  | 'ai'
  | 'practice'
  | 'domain'
  | 'tool';

/**
 * `confidence` separates demonstrated skills from ones a resume only lists as
 * exposure. A job asking for something the candidate has merely been exposed to
 * must not score as a full match.
 */
export type SkillConfidence = 'demonstrated' | 'familiar' | 'exposure';

export interface CandidateSkill {
  id?: number;
  name: string;
  category: SkillCategory;
  confidence: SkillConfidence;
  /** Only set when the resume states it explicitly. Never inferred. */
  yearsExperience: number | null;
  source: FactSource;
}

export interface CandidateExperience {
  id?: number;
  employer: string;
  title: string;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
  location: string | null;
  /** Verbatim bullet points from the resume. */
  highlights: string[];
  source: FactSource;
  sortOrder: number;
}

export interface CandidateProject {
  id?: number;
  name: string;
  description: string;
  technologies: string[];
  url: string | null;
  highlights: string[];
  source: FactSource;
  sortOrder: number;
}

/**
 * Education is modelled carefully: `completed` defaults to false and is only
 * true when the source says a credential was awarded. Coursework is not a
 * degree, and the matching engine depends on that distinction.
 */
export interface CandidateEducation {
  id?: number;
  institution: string;
  credential: string;
  field: string | null;
  startDate: string | null;
  endDate: string | null;
  completed: boolean;
  notes: string | null;
  source: FactSource;
  sortOrder: number;
}

export interface CandidateProfile {
  id?: number;
  fullName: string;
  headline: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  summary: string | null;
  /** Stated on the resume, not inferred from dates. Null when unstated. */
  yearsExperience: number | null;
  /** True only if a completed degree is verified. Drives degree-gap scoring. */
  hasCompletedBachelors: boolean;
  hasCompletedMasters: boolean;
  hasSecurityClearance: boolean;
  isUsWorkAuthorized: boolean | null;
  requiresSponsorship: boolean | null;
  openToRelocation: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** Everything the matching engine is allowed to know about the candidate. */
export interface CandidateDossier {
  profile: CandidateProfile;
  skills: CandidateSkill[];
  experiences: CandidateExperience[];
  projects: CandidateProject[];
  education: CandidateEducation[];
}

export type ResumeVariant =
  'software_engineering' | 'ai_automation' | 'systems_implementation' | 'technical_project';

export const RESUME_VARIANTS: readonly ResumeVariant[] = [
  'software_engineering',
  'ai_automation',
  'systems_implementation',
  'technical_project',
] as const;

export const RESUME_VARIANT_LABELS: Record<ResumeVariant, string> = {
  software_engineering: 'Software Engineering',
  ai_automation: 'AI Automation',
  systems_implementation: 'Systems / Implementation',
  technical_project: 'Technical Project',
};

export interface ResumeRecord {
  id: number;
  filename: string;
  variant: ResumeVariant;
  path: string;
  hash: string;
  label: string | null;
  isActive: boolean;
  createdAt: string;
}
