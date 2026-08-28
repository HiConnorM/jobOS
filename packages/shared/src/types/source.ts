import type { AtsProvider } from './job.js';

/**
 * How a configured source delivers jobs.
 *
 * This is the distinction the original model lacked: an Ashby board belongs to
 * exactly one employer, while Remote OK carries jobs from hundreds. Conflating
 * the two made "the company this job came from" ambiguous, which is wrong in a
 * way that shows up directly in the UI.
 */
export type SourceKind =
  /** One employer's own ATS board or career page. */
  | 'employer_ats'
  /** A board-wide API carrying many employers' jobs. */
  | 'aggregate_api'
  /** An RSS or Atom feed. */
  | 'rss'
  /** A JSON feed with declarative field mappings. */
  | 'json_feed'
  /** A public career page carrying schema.org JobPosting JSON-LD. */
  | 'jsonld_page'
  /** Surfaces leads but is not itself a citable posting; needs resolution. */
  | 'discovery'
  /** Jobs the user imported by hand or via a structured bridge. */
  | 'manual_import';

export const SOURCE_KINDS: readonly SourceKind[] = [
  'employer_ats',
  'aggregate_api',
  'rss',
  'json_feed',
  'jsonld_page',
  'discovery',
  'manual_import',
] as const;

export const SOURCE_KIND_LABELS: Record<SourceKind, string> = {
  employer_ats: 'Employer board',
  aggregate_api: 'Aggregate API',
  rss: 'RSS / Atom feed',
  json_feed: 'JSON feed',
  jsonld_page: 'Career page (JSON-LD)',
  discovery: 'Discovery source',
  manual_import: 'Manual import',
};

/**
 * Provenance quality, 0–100. Higher wins when several sources resolve to the
 * same job.
 *
 * The ordering encodes one idea: the closer a record is to the employer's own
 * system, the more trustworthy its description, salary, and application URL.
 * An aggregator's copy is a pointer, not the source of truth — which is why a
 * newer aggregator record must never displace a canonical employer posting.
 */
export const SOURCE_PRIORITY = {
  /** The employer's own ATS or career page. */
  EMPLOYER_ATS: 100,
  /** USAJOBS — the official system of record for US federal hiring. */
  OFFICIAL_GOVERNMENT: 95,
  /** schema.org JobPosting published by the employer itself. */
  EMPLOYER_JSONLD: 90,
  /** A curated, human-reviewed remote board. */
  CURATED_BOARD: 80,
  /** A general aggregate job board. */
  AGGREGATE_BOARD: 70,
  /** A lead that still needs resolving to a real posting. */
  DISCOVERY: 50,
  /** Imported by hand; trust depends on where the user got it. */
  MANUAL: 60,
} as const;

export type SourcePriority = (typeof SOURCE_PRIORITY)[keyof typeof SOURCE_PRIORITY];

export function defaultPriorityForKind(kind: SourceKind): number {
  switch (kind) {
    case 'employer_ats':
      return SOURCE_PRIORITY.EMPLOYER_ATS;
    case 'jsonld_page':
      return SOURCE_PRIORITY.EMPLOYER_JSONLD;
    case 'aggregate_api':
    case 'rss':
    case 'json_feed':
      return SOURCE_PRIORITY.AGGREGATE_BOARD;
    case 'discovery':
      return SOURCE_PRIORITY.DISCOVERY;
    case 'manual_import':
      return SOURCE_PRIORITY.MANUAL;
  }
}

/**
 * What kind of engagement a posting is.
 *
 * Freelance project rates and annual salaries are not comparable numbers, so
 * they are classified rather than mixed. Compensation scoring only compares
 * like with like.
 */
export type OpportunityClass = 'employment' | 'contract_employment' | 'freelance_project';

export const OPPORTUNITY_CLASSES: readonly OpportunityClass[] = [
  'employment',
  'contract_employment',
  'freelance_project',
] as const;

export const OPPORTUNITY_CLASS_LABELS: Record<OpportunityClass, string> = {
  employment: 'Employment',
  contract_employment: 'Contract',
  freelance_project: 'Freelance project',
};

/** Every provider JobOS can scan. Extends the original ATS-only list. */
export type SourceProvider =
  | AtsProvider
  | 'remoteok'
  | 'weworkremotely'
  | 'remotive'
  | 'jobicy'
  | 'usajobs'
  | 'nodesk'
  | 'remote100k'
  | 'hiringcafe'
  | 'ratracerebellion'
  | 'arc'
  | 'wellfound'
  | 'contra'
  | 'indeed_import'
  | 'linkedin_manual'
  | 'generic_rss'
  | 'generic_jsonld';

/**
 * Attribution a source requires consumers to preserve. We Work Remotely and
 * Remotive both ask for it, and honouring that is a condition of using their
 * public feeds.
 */
export interface SourceAttribution {
  text: string;
  url: string;
}

/** A configured source being scanned. */
export interface SourceConfig {
  id: number;
  name: string;
  provider: SourceProvider;
  sourceKind: SourceKind;
  /** Board slug, feed URL, or API base — meaning depends on the provider. */
  identifier: string;
  /** Set only for `employer_ats`: the single employer this board belongs to. */
  employerId: number | null;
  enabled: boolean;
  priority: number;
  /** Null follows the global scan interval. */
  scanInterval: string | null;
  /** A provider-mandated floor, e.g. Remotive asks for at most a few a day. */
  minScanIntervalMinutes: number | null;
  attribution: SourceAttribution | null;
  markets: string[];
  /** Declarative field mappings for generic RSS/JSON sources. */
  config: Record<string, unknown>;
  requiresApiKey: boolean;
  notes: string | null;
  lastScanAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastJobCount: number | null;
  createdAt: string;
}

export interface SourceConfigInput {
  name: string;
  provider: SourceProvider;
  sourceKind: SourceKind;
  identifier: string;
  employerId?: number | null;
  employerName?: string | null;
  enabled?: boolean;
  priority?: number;
  scanInterval?: string | null;
  minScanIntervalMinutes?: number | null;
  attribution?: SourceAttribution | null;
  markets?: string[];
  config?: Record<string, unknown>;
  requiresApiKey?: boolean;
  notes?: string | null;
  industry?: string | null;
  careerPageUrl?: string | null;
}

/** An employer, independent of where their jobs were found. */
export interface Employer {
  id: number;
  /** Lowercased, suffix-stripped name used for matching. */
  normalizedName: string;
  displayName: string;
  domain: string | null;
  careerPageUrl: string | null;
  industry: string | null;
  notes: string | null;
  createdAt: string;
}

/** One source's record of a job. A canonical job may have several. */
export interface JobSourceOccurrence {
  id: number;
  jobId: number;
  sourceConfigId: number | null;
  provider: SourceProvider;
  externalId: string;
  sourceUrl: string;
  applyUrl: string;
  priority: number;
  /** True for the occurrence currently supplying the canonical job data. */
  isCanonical: boolean;
  /** The employer name as this source stated it, for provenance display. */
  employerNameAtSource: string;
  firstSeenAt: string;
  lastSeenAt: string;
}

/**
 * Normalise an employer name for matching.
 *
 * "Acme, Inc." and "Acme Inc" and "ACME" are the same employer. Getting this
 * wrong in either direction is costly: too loose merges distinct companies,
 * too strict shows the same employer several times and breaks cross-source
 * deduplication.
 */
export function normalizeEmployerName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      // Drop legal suffixes, which sources punctuate inconsistently.
      .replace(
        /[,.]?\s*\b(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|ag|sa|s\.a|bv|b\.v|plc|pty|pte|oy|ab|as|nv|n\.v|srl|spa|kk|k\.k)\b\.?/g,
        ' ',
      )
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** Pull a bare registrable domain out of a URL, for employer matching. */
export function employerDomainFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const { hostname } = new URL(url.startsWith('http') ? url : `https://${url}`);
    const host = hostname.toLowerCase().replace(/^www\./, '');
    // ATS hosts identify the vendor, not the employer.
    if (
      /(^|\.)(ashbyhq|lever|greenhouse|smartrecruiters|workable|recruitee|myworkdayjobs|icims|jobvite|bamboohr|paylocity|adp|ukg|successfactors|oraclecloud|dayforcehcm|remoteok|weworkremotely|remotive|jobicy|usajobs|linkedin|indeed|wellfound|angel|arc|hiring)\.(com|co|io|dev|gov|net|org)$/.test(
        host,
      )
    ) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}
