import type {
  EmploymentType,
  MetroArea,
  NormalizedJob,
  OpportunityClass,
  ParsedLocation,
  SalaryInfo,
} from '@jobos/shared';
import {
  employerDomainFromUrl,
  htmlToText,
  sanitizeDescriptionHtml,
  SOURCE_PRIORITY,
} from '@jobos/shared';
import { classifyRemoteType, parseLocations, parseSalaryFromText } from '@jobos/matching';

export interface NormalizeInput {
  provider: NormalizedJob['provider'];
  externalId: string;
  /** Who is hiring — never the aggregator's name. */
  employerName: string;
  employerDomain?: string | null;
  employerCareerUrl?: string | null;
  /** The identifier of the source this came from. */
  sourceIdentifier: string;
  /** Provenance quality; defaults to the aggregate-board level. */
  priority?: number;
  opportunityClass?: OpportunityClass;
  isDiscoveryOnly?: boolean;
  tags?: string[];
  title: string;
  descriptionHtml: string | null;
  descriptionPlain?: string | null;
  locationRaw: string | null;
  employmentTypeRaw?: string | null;
  workplaceTypeRaw?: string | null;
  providerIsRemote?: boolean | null;
  department?: string | null;
  team?: string | null;
  structuredSalary?: SalaryInfo | null;
  postedAt?: string | null;
  applyUrl: string;
  sourceUrl: string;
  metros: MetroArea[];
  raw: unknown;
}

/**
 * The single place a provider payload becomes a {@link NormalizedJob}.
 *
 * Every adapter routes through here so that description cleaning, location
 * parsing, remote classification, and the salary fallback behave identically
 * across sources. Divergence between adapters is exactly what makes a
 * multi-source job store untrustworthy.
 */
export function normalizeJob(input: NormalizeInput): NormalizedJob {
  const descriptionHtml = input.descriptionHtml
    ? sanitizeDescriptionHtml(input.descriptionHtml)
    : null;
  const descriptionText =
    input.descriptionPlain?.trim() ||
    (input.descriptionHtml ? htmlToText(input.descriptionHtml) : '') ||
    '';

  const locations: ParsedLocation[] = parseLocations(input.locationRaw, input.metros);

  const remoteType = classifyRemoteType({
    providerWorkplaceType: input.workplaceTypeRaw ?? null,
    providerIsRemote: input.providerIsRemote ?? null,
    locations,
    title: input.title,
    descriptionText,
  });

  // Most providers do not publish structured compensation, so fall back to the
  // description. Many US postings are legally required to state a range there.
  const salary = input.structuredSalary ?? parseSalaryFromText(descriptionText);

  return {
    provider: input.provider,
    externalId: input.externalId,
    employerName: input.employerName.trim(),
    employerDomain: input.employerDomain ?? employerDomainFromUrl(input.employerCareerUrl),
    employerCareerUrl: input.employerCareerUrl ?? null,
    sourceIdentifier: input.sourceIdentifier,
    priority: input.priority ?? SOURCE_PRIORITY.AGGREGATE_BOARD,
    opportunityClass: input.opportunityClass ?? 'employment',
    isDiscoveryOnly: input.isDiscoveryOnly ?? false,
    tags: [...new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 25),
    title: cleanTitle(input.title),
    descriptionHtml,
    descriptionText,
    locationRaw: input.locationRaw?.trim() ?? null,
    locations,
    remoteType,
    employmentType: normalizeEmploymentType(input.employmentTypeRaw),
    department: input.department?.trim() || null,
    team: input.team?.trim() || null,
    salary,
    postedAt: normalizeDate(input.postedAt),
    applyUrl: input.applyUrl,
    sourceUrl: input.sourceUrl,
    raw: input.raw,
  };
}

/** Providers frequently emit leading spaces and doubled whitespace in titles. */
export function cleanTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim();
}

export function normalizeEmploymentType(value: string | null | undefined): EmploymentType {
  if (!value) return 'unknown';
  const v = value.toLowerCase().replace(/[\s_-]/g, '');
  if (v.includes('fulltime') || v === 'full' || v === 'permanent' || v === 'regular')
    return 'full_time';
  if (v.includes('parttime') || v === 'part') return 'part_time';
  if (v.includes('contract') || v.includes('contractor') || v.includes('freelance'))
    return 'contract';
  if (v.includes('intern')) return 'internship';
  if (v.includes('temp') || v.includes('seasonal')) return 'temporary';
  return 'unknown';
}

/**
 * Accept the several date shapes providers use (ISO strings, epoch millis,
 * epoch seconds) and emit ISO-8601 or null. A bad date must never become
 * "today" — recency is scored, so a wrong date silently mis-ranks the job.
 */
export function normalizeDate(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'number') {
    // Values below ~1e12 are seconds, above are milliseconds.
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  const numeric = Number(value);
  if (Number.isFinite(numeric) && /^\d+$/.test(value.trim())) {
    return normalizeDate(numeric);
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  // Guard against obviously wrong dates from malformed feeds.
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return date.toISOString();
}

/** Join a provider's multiple location fields into one raw string. */
export function joinLocations(values: (string | null | undefined)[]): string | null {
  const parts = values.map((v) => v?.trim()).filter((v): v is string => Boolean(v && v.length > 0));
  const unique = [...new Set(parts)];
  return unique.length > 0 ? unique.join('; ') : null;
}
