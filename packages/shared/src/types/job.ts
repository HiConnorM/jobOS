/** Where a posting came from. New providers are added as adapters are written. */
import type { OpportunityClass, SourceProvider } from './source.js';

export type AtsProvider =
  'ashby' | 'lever' | 'greenhouse' | 'smartrecruiters' | 'workable' | 'recruitee' | 'custom_json';

export const ATS_PROVIDERS: readonly AtsProvider[] = [
  'ashby',
  'lever',
  'greenhouse',
  'smartrecruiters',
  'workable',
  'recruitee',
  'custom_json',
] as const;

/**
 * How a role is worked. `unknown` is a real answer, not a failure — many
 * postings genuinely do not say, and pretending otherwise corrupts scoring.
 */
export type RemoteType = 'remote' | 'hybrid' | 'onsite' | 'unknown';

export type EmploymentType =
  'full_time' | 'part_time' | 'contract' | 'internship' | 'temporary' | 'unknown';

export type SalaryPeriod = 'year' | 'month' | 'week' | 'day' | 'hour' | 'unknown';

/** How confident we are in a salary figure, which affects how it is scored. */
export type SalarySource = 'structured' | 'parsed_text';

export interface SalaryInfo {
  min: number | null;
  max: number | null;
  currency: string;
  period: SalaryPeriod;
  /** Period-normalised for comparison. The original min/max/period are preserved above. */
  annualMin: number | null;
  annualMax: number | null;
  /** The literal text the figure came from, for display and debugging. */
  raw: string | null;
  source: SalarySource;
}

export interface ParsedLocation {
  raw: string;
  city: string | null;
  state: string | null;
  stateCode: string | null;
  country: string | null;
  isRemote: boolean;
  /** Id of a configured metro this location falls inside, if any. */
  metroId: string | null;
}

/**
 * The single internal shape every adapter must produce. Everything downstream —
 * dedupe, scoring, the UI — reads this and never a provider-specific payload.
 *
 * Employer and source are deliberately separate fields. A Microsoft job found
 * through Remote OK has `employerName: 'Microsoft'` and `provider: 'remoteok'`;
 * collapsing those into one "company" is what made aggregate boards
 * unrepresentable in the original model.
 */
export interface NormalizedJob {
  /** Where this record was fetched from. */
  provider: SourceProvider;
  /** The provider's own id for this posting. Stable across scans. */
  externalId: string;
  /** Who is actually hiring. Never the aggregator's name. */
  employerName: string;
  /** The employer's own domain, when the source states it. */
  employerDomain?: string | null;
  /** The employer's own careers page, when the source states it. */
  employerCareerUrl?: string | null;
  /** The identifier used to reach this source (board slug or feed URL). */
  sourceIdentifier: string;
  /** Provenance quality of this record. See SOURCE_PRIORITY. */
  priority?: number;
  /** Salaried, contract, or freelance. Defaults to employment. */
  opportunityClass?: OpportunityClass;
  /**
   * True when this record only points at a posting rather than being one.
   * A discovery record can exist without ever becoming canonical.
   */
  isDiscoveryOnly?: boolean;
  /** Tags or categories the source published, kept for provenance and filters. */
  tags?: string[];
  title: string;
  descriptionHtml: string | null;
  descriptionText: string;
  locationRaw: string | null;
  locations: ParsedLocation[];
  remoteType: RemoteType;
  employmentType: EmploymentType;
  department: string | null;
  team: string | null;
  salary: SalaryInfo | null;
  /** ISO-8601, or null when the provider does not publish a date. */
  postedAt: string | null;
  applyUrl: string;
  sourceUrl: string;
  /** Original provider payload, retained for debugging and re-normalisation. */
  raw: unknown;
}

/** A stored job, as it exists in the local database. */
export interface JobRecord {
  id: number;
  provider: SourceProvider;
  externalId: string;
  employerId: number;
  employerName: string;
  title: string;
  normalizedTitle: string;
  descriptionHtml: string | null;
  descriptionText: string;
  locationRaw: string | null;
  locations: ParsedLocation[];
  remoteType: RemoteType;
  employmentType: EmploymentType;
  department: string | null;
  team: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: SalaryPeriod | null;
  salaryAnnualMin: number | null;
  salaryAnnualMax: number | null;
  salaryRaw: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  applyUrl: string;
  sourceUrl: string;
  contentHash: string;
  dedupeKey: string;
  isActive: boolean;
  closedAt: string | null;
}
