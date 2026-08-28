import type { SourceConfig, NormalizedJob } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import type { FetchContext, JobSourceAdapter, RawRecord } from '../types.js';
import { asArray, asBoolean, asNumber, asRecord, asString } from '../types.js';
import { joinLocations, normalizeJob } from '../normalize.js';

const BASE = 'https://api.smartrecruiters.com/v1/companies';
const PAGE_SIZE = 100;
/** Bound the crawl so one very large board cannot stall an entire scan. */
const MAX_PAGES = 12;
/** Detail fetches are one request each, so only the first N are worth it. */
const MAX_DETAIL_FETCHES = 120;

/**
 * SmartRecruiters public postings.
 *
 * The list endpoint returns summaries only, so a second request per posting is
 * needed for the description. That is expensive, so detail fetches are capped
 * and individual failures are tolerated — a posting with a title and location
 * but no body is still worth surfacing, and losing the whole board would be
 * far worse.
 */
export const smartRecruitersAdapter: JobSourceAdapter = {
  id: 'smartrecruiters',
  label: 'SmartRecruiters',
  identifierHint: 'Company identifier from careers.smartrecruiters.com/<id>',

  canHandle: (source) => source.provider === 'smartrecruiters',

  endpointFor: (identifier) =>
    `${BASE}/${encodeURIComponent(identifier)}/postings?limit=${PAGE_SIZE}`,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const summaries = await fetchAllSummaries(source, context);

    const jobs: NormalizedJob[] = [];
    let detailBudget = MAX_DETAIL_FETCHES;

    for (const summary of summaries) {
      const id = asString(summary.id);
      const title = asString(summary.name);
      if (!id || !title) continue;

      const location = asRecord(summary.location);
      const cityRegion = [asString(location?.city), asString(location?.region)]
        .filter(Boolean)
        .join(', ');
      const country = asString(location?.country);
      const locationRaw = joinLocations([
        cityRegion || null,
        country && country.toUpperCase() !== 'US' ? country : null,
        asBoolean(location?.remote) ? 'Remote' : null,
      ]);

      const applyUrl =
        asString(summary.applyUrl) ??
        asString(summary.ref) ??
        `https://jobs.smartrecruiters.com/${source.identifier}/${id}`;

      let detail: RawRecord | null = null;
      if (detailBudget > 0) {
        detail = await fetchDetail(source, id, context);
        detailBudget--;
      }

      jobs.push(
        normalizeJob({
          provider: 'smartrecruiters',
          externalId: id,
          employerName: asString(asRecord(summary.company)?.name) ?? source.name,
          sourceIdentifier: source.identifier,
          priority: SOURCE_PRIORITY.EMPLOYER_ATS,
          title,
          descriptionHtml: buildDescription(detail),
          locationRaw,
          employmentTypeRaw: asString(asRecord(summary.typeOfEmployment)?.label),
          workplaceTypeRaw: asBoolean(location?.remote) ? 'remote' : null,
          providerIsRemote: asBoolean(location?.remote),
          department: asString(asRecord(summary.department)?.label),
          structuredSalary: null,
          postedAt: asString(summary.releasedDate) ?? asString(summary.createdOn),
          applyUrl,
          sourceUrl: applyUrl,
          metros: context.metros,
          raw: detail ? { summary, detail } : { summary },
        }),
      );
    }

    return jobs;
  },
};

async function fetchAllSummaries(
  source: SourceConfig,
  context: FetchContext,
): Promise<RawRecord[]> {
  const summaries: RawRecord[] = [];
  let offset = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${BASE}/${encodeURIComponent(source.identifier)}/postings?limit=${PAGE_SIZE}&offset=${offset}`;
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });
    const root = asRecord(payload);
    if (!root) throw new AppError('SOURCE_PARSE', 'SmartRecruiters response was not an object');

    const content = asArray(root.content)
      .map((c) => asRecord(c))
      .filter((c): c is RawRecord => c !== null);
    summaries.push(...content);

    const totalFound = asNumber(root.totalFound) ?? content.length;
    offset += PAGE_SIZE;
    if (content.length < PAGE_SIZE || offset >= totalFound) break;
  }

  return summaries;
}

async function fetchDetail(
  source: SourceConfig,
  postingId: string,
  context: FetchContext,
): Promise<RawRecord | null> {
  try {
    const url = `${BASE}/${encodeURIComponent(source.identifier)}/postings/${encodeURIComponent(postingId)}`;
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });
    return asRecord(payload);
  } catch (err) {
    // A cancelled scan must propagate; a single missing description must not.
    if (err instanceof AppError && err.code === 'CANCELLED') throw err;
    return null;
  }
}

function buildDescription(detail: RawRecord | null): string | null {
  if (!detail) return null;
  const sections = asRecord(asRecord(detail.jobAd)?.sections);
  if (!sections) return null;

  const html = [
    asString(asRecord(sections.companyDescription)?.text),
    asString(asRecord(sections.jobDescription)?.text),
    asString(asRecord(sections.qualifications)?.text),
    asString(asRecord(sections.additionalInformation)?.text),
  ]
    .filter((s): s is string => Boolean(s))
    .join('\n');

  return html || null;
}
