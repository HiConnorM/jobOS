import type { RemoteType, SalaryPeriod, ParsedLocation } from './job.js';
import type { OpportunityClass, SourceAttribution, SourceKind, SourceProvider } from './source.js';
import type { ApplicationStatus } from './application.js';
import type { FreshnessAssessment, FreshnessConfidence } from './freshness.js';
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
  employerId: number;
  employerName: string;
  provider: SourceProvider;
  /** Name of the source currently supplying the canonical record. */
  canonicalSourceName: string | null;
  /** Name of the source that found this job first, when it differs. */
  discoveredViaName: string | null;
  /** How many distinct sources have reported this job. */
  sourceCount: number;
  /** Confidence that this posting is as new as it claims. */
  freshness: FreshnessConfidence;
  /** Prior postings of the same role by this employer. */
  repostCount: number;
  opportunityClass: OpportunityClass;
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

export interface JobSourceRef {
  /** The occurrence row's own id — not a source id. */
  id: number;
  /**
   * The configured source this occurrence came from, or null if that source has
   * since been deleted. Compare against `JobDetail.discoveredVia.id`; comparing
   * `id` there would be comparing two different id spaces.
   */
  sourceConfigId: number | null;
  provider: SourceProvider;
  sourceName: string | null;
  sourceKind: SourceKind | null;
  sourceUrl: string;
  applyUrl: string;
  priority: number;
  isCanonical: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  attribution: SourceAttribution | null;
}

export interface JobDetail {
  id: number;
  provider: SourceProvider;
  externalId: string;
  employerId: number;
  employerName: string;
  employerDomain: string | null;
  employerCareerUrl: string | null;
  companyIndustry: string | null;
  opportunityClass: OpportunityClass;
  tags: string[];
  /** The source supplying the canonical description and application URL. */
  canonicalSource: JobSourceRef | null;
  /** Where this job was first spotted, retained even after promotion. */
  discoveredVia: { id: number; name: string; provider: SourceProvider } | null;
  /** Every source that has reported this job, canonical first. */
  occurrences: JobSourceRef[];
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
  /** What the observed history says about the claimed posting date. */
  freshness: FreshnessAssessment;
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
  sourcesEnabled: number;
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
  /** Configured sources — not to be confused with JobListItem.sourceCount. */
  configuredSourceCount: number;
  employerCount: number;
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

/**
 * Per-source performance. The point is deciding whether a board earns its
 * scan: raw volume is easy, but "unique jobs I would not otherwise have seen,
 * that turned into interviews" is what actually matters.
 */
export interface SourcePerformance {
  sourceId: number;
  name: string;
  provider: SourceProvider;
  sourceKind: SourceKind;
  enabled: boolean;
  priority: number;
  /** Postings this source reported, including ones it lost to a better source. */
  fetched: number;
  /** Jobs no other source reported. */
  unique: number;
  /** Jobs it reported that another source also had. */
  duplicates: number;
  duplicateRate: number;
  /** Jobs where this source currently supplies the canonical record. */
  canonical: number;
  /** Jobs it first discovered but later lost to a higher-priority source. */
  promotedAway: number;
  highFit: number;
  applications: number;
  interviews: number;
  offers: number;
  /** Median age in days of the postings it currently carries. */
  medianAgeDays: number | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}
