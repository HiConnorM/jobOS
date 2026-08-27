import type { AtsProvider, RemoteType, SalaryPeriod, ParsedLocation } from './job.js';
import type { ApplicationStatus } from './application.js';
import type {
  DimensionScore,
  JobAnalysis,
  MatchExplanation,
  MatchPenalty,
  MatchTier,
  RoleFamily,
} from './matching.js';
import type { ResumeVariant } from './candidate.js';

/** One row in the Discover table. Deliberately narrow so lists stay fast. */
export interface JobListItem {
  id: number;
  title: string;
  companyId: number;
  companyName: string;
  provider: AtsProvider;
  locationLabel: string;
  remoteType: RemoteType;
  salaryLabel: string | null;
  salaryAnnualMax: number | null;
  postedAt: string | null;
  firstSeenAt: string;
  score: number | null;
  tier: MatchTier | null;
  primaryRoleFamily: RoleFamily | null;
  status: ApplicationStatus;
  applyUrl: string;
  degreeRequired: boolean;
  clearanceRequired: boolean;
  riskCount: number;
  isHidden: boolean;
  sentiment: 'like' | 'dislike' | null;
}

export interface JobDetail {
  id: number;
  provider: AtsProvider;
  externalId: string;
  companyId: number;
  companyName: string;
  companyIndustry: string | null;
  title: string;
  descriptionHtml: string | null;
  descriptionText: string;
  locationRaw: string | null;
  locations: ParsedLocation[];
  locationLabel: string;
  remoteType: RemoteType;
  employmentType: string;
  department: string | null;
  team: string | null;
  salaryLabel: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: SalaryPeriod | null;
  salaryAnnualMin: number | null;
  salaryAnnualMax: number | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  applyUrl: string;
  sourceUrl: string;
  isActive: boolean;
  /** Other source records that resolved to this same canonical job. */
  duplicateSources: { provider: AtsProvider; sourceUrl: string; companyName: string }[];
  match: {
    score: number;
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
  } | null;
  application: {
    id: number;
    status: ApplicationStatus;
    appliedAt: string | null;
    notes: string | null;
    resumeVariant: ResumeVariant | null;
    outcome: string | null;
  } | null;
  feedback: {
    sentiment: 'like' | 'dislike' | null;
    skipReason: string | null;
    scoreAdjustment: number;
    notes: string | null;
  } | null;
}

export interface TierCounts {
  excellent: number;
  strong: number;
  possible: number;
  deprioritized: number;
  total: number;
}

export interface DashboardSummary {
  newJobsToday: number;
  newJobsThisWeek: number;
  highFitOpen: number;
  applicationsThisWeek: number;
  applicationsTotal: number;
  interviewsActive: number;
  offers: number;
  tierCounts: TierCounts;
  recentJobs: JobListItem[];
  lastScanAt: string | null;
  nextScanAt: string | null;
  scanRunning: boolean;
  activeJobs: number;
  totalJobs: number;
  companiesEnabled: number;
}

export interface FacetCount {
  value: string;
  label: string;
  count: number;
}

export interface JobFacets {
  tiers: FacetCount[];
  remoteTypes: FacetCount[];
  roleFamilies: FacetCount[];
  metros: FacetCount[];
  companies: FacetCount[];
  statuses: FacetCount[];
}

export interface JobQueryResult {
  items: JobListItem[];
  total: number;
  counts: TierCounts;
}

export interface MissingSkillStat {
  skill: string;
  jobCount: number;
  averageScore: number;
  exampleTitles: string[];
}

export interface RoleFamilyPerformance {
  roleFamily: RoleFamily;
  label: string;
  applications: number;
  interviews: number;
  offers: number;
  rejections: number;
  interviewRate: number;
}

export interface MetroOpportunity {
  metroId: string;
  metroName: string;
  matchingRoles: number;
  averageScore: number;
  medianSalary: number | null;
  degreeRequiredPct: number;
  clearanceRequiredPct: number;
  remoteAvailable: number;
}

export interface ResumePerformance {
  variant: ResumeVariant;
  label: string;
  applications: number;
  interviews: number;
  interviewRate: number;
}

export interface SalaryBandPerformance {
  band: string;
  applications: number;
  interviews: number;
  interviewRate: number;
}

export interface FunnelStage {
  status: ApplicationStatus;
  label: string;
  count: number;
}

export interface AnalyticsOverview {
  funnel: FunnelStage[];
  roleFamilies: RoleFamilyPerformance[];
  resumes: ResumePerformance[];
  salaryBands: SalaryBandPerformance[];
  remoteVsOnsite: {
    label: string;
    applications: number;
    interviews: number;
    interviewRate: number;
  }[];
  topTechnologies: { skill: string; jobCount: number }[];
  totalApplications: number;
  totalInterviews: number;
  overallInterviewRate: number;
}

export interface DiagnosticsInfo {
  appVersion: string;
  electronVersion: string;
  nodeVersion: string;
  chromeVersion: string;
  platform: string;
  databasePath: string;
  databaseSizeBytes: number;
  jobCount: number;
  activeJobCount: number;
  companyCount: number;
  applicationCount: number;
  logCount: number;
  aiProviderAvailable: boolean;
  aiProviderLabel: string;
}

export interface ScanProgressEvent {
  runId: number;
  phase: 'starting' | 'source' | 'scoring' | 'finalizing' | 'done';
  completed: number;
  total: number;
  currentSource: string | null;
  jobsAdded: number;
  jobsUpdated: number;
  errors: number;
}

export interface SourceTestResult {
  ok: boolean;
  jobCount: number;
  sampleTitles: string[];
  error: string | null;
  durationMs: number;
}
