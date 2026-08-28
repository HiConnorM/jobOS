import type { NormalizedJob, SourceConfig } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY, shortHash } from '@jobos/shared/node';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { normalizeJob } from '../normalize.js';
import {
  extractJobPostings,
  locationTextFromJsonLd,
  workplaceTypeFromJsonLd,
  type JsonLdJobPosting,
} from '../feeds/jsonld.js';

/**
 * A generic career-page adapter driven by schema.org JobPosting markup.
 *
 * This is the coverage story for large employers. Banks, insurers, hospitals,
 * universities, and manufacturers overwhelmingly run Workday, iCIMS, Oracle, or
 * SuccessFactors — platforms with no usable public API — but they publish
 * JobPosting JSON-LD because Google requires it for Google Jobs indexing.
 * Reading that markup gets their jobs without touching a single undocumented
 * private endpoint.
 *
 * The identifier is a public listing URL. Where that page carries several
 * postings, all of them are read; where it carries one, one is read.
 */
export const jsonLdPageAdapter: JobSourceAdapter = {
  id: 'generic_jsonld',
  label: 'Career page (JSON-LD)',
  identifierHint: 'Full URL of a public job listing or search page',

  canHandle: (source) => source.provider === 'generic_jsonld',

  endpointFor: (identifier) => identifier,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    if (!/^https?:\/\//i.test(source.identifier)) {
      throw new AppError('VALIDATION', 'A JSON-LD source must be a full http(s) URL');
    }

    const html = await context.http.fetchText(source.identifier, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const postings = extractJobPostings(html);
    if (postings.length === 0) {
      throw new AppError('SOURCE_PARSE', 'No schema.org JobPosting markup found on that page');
    }

    return postings
      .filter((p) => !isExpired(p))
      .map((posting) => toNormalized(posting, source, context));
  },
};

/**
 * A posting past its `validThrough` date is closed. Ingesting it would put a
 * dead listing in the queue with a plausible-looking date.
 */
function isExpired(posting: JsonLdJobPosting, now = new Date()): boolean {
  if (!posting.validThrough) return false;
  const expiry = new Date(posting.validThrough);
  return !Number.isNaN(expiry.getTime()) && expiry.getTime() < now.getTime();
}

function toNormalized(
  posting: JsonLdJobPosting,
  source: SourceConfig,
  context: FetchContext,
): NormalizedJob {
  const url = posting.url ?? source.identifier;
  // Prefer the employer's own identifier; fall back to a content hash so the
  // same posting produces the same id across scans.
  const externalId =
    posting.identifier ??
    shortHash(`${source.identifier}|${posting.title}|${posting.employerName ?? ''}`, 20);

  return normalizeJob({
    provider: 'generic_jsonld',
    externalId: `jsonld-${externalId}`,
    // A career page belongs to its employer; the source name is the fallback
    // only when the markup omits hiringOrganization.
    employerName: posting.employerName ?? source.name,
    employerCareerUrl: posting.employerUrl ?? source.identifier,
    sourceIdentifier: source.identifier,
    title: posting.title ?? 'Untitled',
    descriptionHtml: posting.descriptionHtml,
    locationRaw: locationTextFromJsonLd(posting),
    employmentTypeRaw: posting.employmentType,
    workplaceTypeRaw: workplaceTypeFromJsonLd(posting),
    structuredSalary: posting.salary,
    postedAt: posting.datePosted,
    applyUrl: url,
    sourceUrl: url,
    metros: context.metros,
    // Markup published by the employer is nearly as good as their ATS feed.
    priority: SOURCE_PRIORITY.EMPLOYER_JSONLD,
    opportunityClass: posting.opportunityClass,
    raw: posting,
  });
}
