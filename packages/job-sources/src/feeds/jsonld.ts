import type { OpportunityClass, SalaryInfo } from '@jobos/shared';
import { buildStructuredSalary, periodFromInterval } from '@jobos/matching';
import { asNumber, asRecord, asString, type RawRecord } from '../types.js';

/**
 * schema.org JobPosting extractor.
 *
 * This is the generic fallback for employer career pages whose ATS JobOS does
 * not support directly. It matters more than it looks: Google requires
 * JobPosting markup for a page to appear in Google Jobs, so most large
 * employers publish it — including the banks, insurers, hospitals, and
 * universities that startup-oriented ATS adapters miss entirely.
 *
 * Nothing here is inferred. A field absent from the markup comes back null and
 * the shared normaliser applies its usual rules; guessing at an employer or a
 * date would be worse than having neither.
 */

export interface JsonLdJobPosting {
  identifier: string | null;
  title: string | null;
  descriptionHtml: string | null;
  datePosted: string | null;
  validThrough: string | null;
  employmentType: string | null;
  employerName: string | null;
  employerUrl: string | null;
  employerLogo: string | null;
  /** Concatenated human-readable locations. */
  locationText: string | null;
  /** TELECOMMUTE when the posting declares itself remote. */
  jobLocationType: string | null;
  /** Where a remote worker may be based, e.g. "USA". */
  applicantLocationRequirements: string[];
  salary: SalaryInfo | null;
  /** True when the employer accepts applications on this page. */
  directApply: boolean | null;
  url: string | null;
  opportunityClass: OpportunityClass;
}

const SCRIPT_RE =
  /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

/**
 * Pull every JobPosting out of an HTML page.
 *
 * Pages nest these in several shapes: a bare object, an array of objects, or an
 * `@graph`. All three are walked, because which one a site uses is an
 * implementation detail of its CMS.
 */
export function extractJobPostings(html: string): JsonLdJobPosting[] {
  const postings: JsonLdJobPosting[] = [];
  const seen = new Set<string>();

  SCRIPT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SCRIPT_RE.exec(html)) !== null) {
    const block = match[1];
    if (!block) continue;

    let parsed: unknown;
    try {
      // Some CMSs emit trailing commas or HTML comments inside the block.
      parsed = JSON.parse(block.replace(/<!--[\s\S]*?-->/g, '').trim());
    } catch {
      continue;
    }

    for (const candidate of collectNodes(parsed)) {
      const posting = toJobPosting(candidate);
      if (!posting?.title) continue;
      const key = `${posting.identifier ?? ''}|${posting.title}|${posting.employerName ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      postings.push(posting);
    }
  }

  return postings;
}

/** Walk a JSON-LD value, yielding every node whose @type is JobPosting. */
function collectNodes(value: unknown, depth = 0): RawRecord[] {
  if (depth > 6) return [];

  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectNodes(entry, depth + 1));
  }

  const record = asRecord(value);
  if (!record) return [];

  const out: RawRecord[] = [];
  if (isJobPosting(record)) out.push(record);

  for (const key of ['@graph', 'itemListElement', 'mainEntity', 'item', 'hasPart']) {
    if (key in record) out.push(...collectNodes(record[key], depth + 1));
  }

  return out;
}

function isJobPosting(record: RawRecord): boolean {
  const type = record['@type'];
  if (typeof type === 'string') return type.toLowerCase() === 'jobposting';
  if (Array.isArray(type)) {
    return type.some((t) => typeof t === 'string' && t.toLowerCase() === 'jobposting');
  }
  return false;
}

function toJobPosting(node: RawRecord): JsonLdJobPosting | null {
  const title = asString(node.title) ?? asString(node.name);
  if (!title) return null;

  const organization = asRecord(node.hiringOrganization);
  const employmentType = normalizeEmploymentTypeValue(node.employmentType);

  return {
    identifier: extractIdentifier(node),
    title,
    descriptionHtml: asString(node.description),
    datePosted: normalizeIsoDate(asString(node.datePosted)),
    validThrough: normalizeIsoDate(asString(node.validThrough)),
    employmentType,
    employerName:
      asString(organization?.name) ??
      asString(organization?.legalName) ??
      asString(node.hiringOrganization),
    employerUrl: asString(organization?.sameAs) ?? asString(organization?.url),
    employerLogo: asString(organization?.logo) ?? asString(asRecord(organization?.logo)?.url),
    locationText: extractLocations(node),
    jobLocationType: asString(node.jobLocationType),
    applicantLocationRequirements: extractApplicantRequirements(node),
    salary: extractSalary(node),
    directApply: asJsonLdBoolean(node.directApply),
    url: asString(node.url),
    opportunityClass: classifyOpportunity(employmentType),
  };
}

/**
 * Read a schema.org boolean.
 *
 * The spec says boolean, but CMS plugins routinely emit the string `"True"` or
 * `"False"` instead — Kaiser Permanente's career pages do exactly this. Taking
 * only real booleans would read their explicit "you cannot apply here" as
 * "unknown", and the URL resolver would then send the user to a page that does
 * not take applications. Anything unrecognised stays null, which means unknown.
 */
function asJsonLdBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return null;
}

/** `identifier` is either a string or a PropertyValue object. */
function extractIdentifier(node: RawRecord): string | null {
  const direct = asString(node.identifier);
  if (direct) return direct;
  const record = asRecord(node.identifier);
  return asString(record?.value) ?? asString(record?.name) ?? null;
}

function extractLocations(node: RawRecord): string | null {
  const entries = Array.isArray(node.jobLocation) ? node.jobLocation : [node.jobLocation];
  const parts: string[] = [];

  for (const entry of entries) {
    const place = asRecord(entry);
    if (!place) continue;
    const address = asRecord(place.address) ?? place;
    const locality = asString(address.addressLocality);
    const region = asString(address.addressRegion);
    const country =
      asString(address.addressCountry) ?? asString(asRecord(address.addressCountry)?.name);

    const label = [locality, region].filter(Boolean).join(', ');
    const full = label || asString(place.name) || null;
    if (!full) continue;

    // A US country marker adds nothing; a foreign one changes the meaning.
    const isUs = country && /^(us|usa|united states)$/i.test(country);
    parts.push(!isUs && country ? `${full}, ${country}` : full);
  }

  const unique = [...new Set(parts)];
  return unique.length > 0 ? unique.join('; ') : null;
}

function extractApplicantRequirements(node: RawRecord): string[] {
  const entries = Array.isArray(node.applicantLocationRequirements)
    ? node.applicantLocationRequirements
    : [node.applicantLocationRequirements];

  return entries
    .map((entry) => asString(asRecord(entry)?.name) ?? asString(entry))
    .filter((name): name is string => Boolean(name));
}

/** `baseSalary` is a MonetaryAmount wrapping a QuantitativeValue. */
function extractSalary(node: RawRecord): SalaryInfo | null {
  const base = asRecord(node.baseSalary) ?? asRecord(node.estimatedSalary);
  if (!base) return null;

  const value = asRecord(base.value);
  const currency = asString(base.currency) ?? asString(value?.currency) ?? 'USD';

  const min = asNumber(value?.minValue) ?? asNumber(base.minValue);
  const max = asNumber(value?.maxValue) ?? asNumber(base.maxValue);
  const single = asNumber(value?.value) ?? asNumber(base.value);

  if (min === null && max === null && single === null) return null;

  return buildStructuredSalary({
    min: min ?? single,
    max: max ?? single,
    currency,
    period: periodFromInterval(asString(value?.unitText) ?? asString(base.unitText)),
    raw: null,
  });
}

const EMPLOYMENT_TYPE_MAP: Record<string, string> = {
  FULL_TIME: 'full_time',
  PART_TIME: 'part_time',
  CONTRACTOR: 'contract',
  TEMPORARY: 'temporary',
  INTERN: 'internship',
  VOLUNTEER: 'temporary',
  PER_DIEM: 'contract',
  OTHER: 'unknown',
};

function normalizeEmploymentTypeValue(value: unknown): string | null {
  const list = Array.isArray(value) ? value : [value];
  for (const entry of list) {
    const text = asString(entry);
    if (!text) continue;
    const key = text.toUpperCase().replace(/[\s-]/g, '_');
    if (key in EMPLOYMENT_TYPE_MAP) return EMPLOYMENT_TYPE_MAP[key]!;
    return text;
  }
  return null;
}

function classifyOpportunity(employmentType: string | null): OpportunityClass {
  if (!employmentType) return 'employment';
  return employmentType === 'contract' ? 'contract_employment' : 'employment';
}

function normalizeIsoDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return date.toISOString();
}

/**
 * Turn a JSON-LD posting's remote signals into a workplace type the shared
 * classifier understands. TELECOMMUTE is schema.org's explicit remote marker
 * and is far more reliable than parsing prose.
 */
export function workplaceTypeFromJsonLd(posting: JsonLdJobPosting): string | null {
  if (posting.jobLocationType && /telecommute/i.test(posting.jobLocationType)) return 'remote';
  return null;
}

/** Location string including any applicant-location restriction. */
export function locationTextFromJsonLd(posting: JsonLdJobPosting): string | null {
  const parts: string[] = [];
  if (posting.locationText) parts.push(posting.locationText);
  if (workplaceTypeFromJsonLd(posting) === 'remote') {
    const requirements = posting.applicantLocationRequirements;
    parts.push(requirements.length > 0 ? `Remote (${requirements.join(', ')})` : 'Remote');
  }
  return parts.length > 0 ? parts.join('; ') : null;
}
