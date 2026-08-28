import type { RemoteType } from './job.js';
import type { RoleFamily, Seniority, ScoreWeights, MatchTier } from './matching.js';

/** A configured target metro. Suburbs let nearby postings match the metro. */
export interface MetroArea {
  id: string;
  name: string;
  stateCode: string;
  /** Additional city names that should resolve to this metro. */
  suburbs: string[];
}

export type RemotePreference = 'remote_only' | 'remote_preferred' | 'any' | 'onsite_preferred';

export interface SearchProfile {
  id: number;
  name: string;
  enabled: boolean;
  /** Metro ids from {@link MetroArea}. Empty means "no metro constraint". */
  metroIds: string[];
  includeRemoteUs: boolean;
  remotePreference: RemotePreference;
  roleFamilies: RoleFamily[];
  minSalary: number | null;
  preferredSalary: number | null;
  /** When true, a posting with no published salary is not penalised. */
  ignoreUnknownSalary: boolean;
  maxSeniority: Seniority | null;
  excludedTerms: string[];
  excludedCompanies: string[];
  sortOrder: number;
  createdAt: string;
}

export interface JobFilter {
  minScore?: number;
  maxScore?: number;
  tiers?: MatchTier[];
  remoteTypes?: RemoteType[];
  metroIds?: string[];
  roleFamilies?: RoleFamily[];
  minSalary?: number;
  postedWithinDays?: number;
  discoveredWithinDays?: number;
  excludeDegreeRequired?: boolean;
  excludeClearanceRequired?: boolean;
  statuses?: string[];
  employerIds?: number[];
  sourceConfigIds?: number[];
  opportunityClasses?: string[];
  search?: string;
  includeInactive?: boolean;
  hiddenOnly?: boolean;
  includeHidden?: boolean;
}

export type JobSortKey = 'fit' | 'newest' | 'salary' | 'lowest_risk' | 'company';

export interface JobQuery {
  filter: JobFilter;
  sort: JobSortKey;
  limit: number;
  offset: number;
}

export interface AppSettings {
  scanInterval: string;
  scanOnStartup: boolean;
  requestsPerMinute: number;
  scoreWeights: ScoreWeights;
  theme: 'dark' | 'light' | 'system';
  minSalary: number | null;
  preferredSalary: number | null;
  ignoreUnknownSalary: boolean;
  metroAreas: MetroArea[];
  aiProvider: 'none' | 'ollama';
  aiBaseUrl: string;
  aiModel: string;
  onboardingComplete: boolean;
  dataDirectory: string | null;
}
