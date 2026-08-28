import type { SourceConfig, NormalizedJob } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asRecord, asString } from '../types.js';
import { joinLocations, normalizeJob } from '../normalize.js';

/** Field names commonly used by company-hosted job feeds. */
const TITLE_KEYS = ['title', 'name', 'jobTitle', 'position', 'text'];
const ID_KEYS = ['id', 'jobId', 'externalId', 'slug', 'reqId', 'requisitionId'];
const URL_KEYS = ['applyUrl', 'apply_url', 'url', 'jobUrl', 'absolute_url', 'link', 'hostedUrl'];
const DESC_KEYS = ['description', 'descriptionHtml', 'content', 'body', 'jobDescription'];
const LOCATION_KEYS = ['location', 'locationName', 'city', 'office', 'workLocation'];
const DATE_KEYS = [
  'postedAt',
  'publishedAt',
  'published_at',
  'createdAt',
  'created_at',
  'datePosted',
];
const DEPT_KEYS = ['department', 'team', 'category', 'function'];
const ARRAY_KEYS = [
  'jobs',
  'positions',
  'openings',
  'results',
  'data',
  'items',
  'offers',
  'content',
];

/**
 * A best-effort adapter for company-hosted JSON feeds.
 *
 * Field names vary endlessly across bespoke career-page APIs, so this probes a
 * list of common shapes rather than pretending one schema exists. Entries it
 * cannot read a title and URL from are skipped, which keeps a partially
 * understood feed useful instead of failing outright.
 */
export const customJsonAdapter: JobSourceAdapter = {
  id: 'custom_json',
  label: 'Custom JSON feed',
  identifierHint: 'Full URL of a public JSON job feed',

  canHandle: (source) => source.provider === 'custom_json',

  endpointFor: (identifier) => identifier,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    if (!/^https?:\/\//i.test(source.identifier)) {
      throw new AppError('VALIDATION', 'A custom JSON source must be a full http(s) URL');
    }

    const payload = await context.http.fetchJson<unknown>(source.identifier, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const entries = extractEntries(payload);
    if (entries.length === 0) {
      throw new AppError('SOURCE_PARSE', 'No recognisable job array found in the feed');
    }

    const jobs: NormalizedJob[] = [];
    for (const entry of entries) {
      const title = pick(entry, TITLE_KEYS);
      const url = pick(entry, URL_KEYS);
      if (!title || !url) continue;

      const id = pick(entry, ID_KEYS) ?? url;

      jobs.push(
        normalizeJob({
          provider: 'custom_json',
          externalId: id,
          employerName: source.name,
          sourceIdentifier: source.identifier,
          priority: SOURCE_PRIORITY.EMPLOYER_ATS,
          title,
          descriptionHtml: pick(entry, DESC_KEYS),
          locationRaw: joinLocations([pick(entry, LOCATION_KEYS)]),
          employmentTypeRaw: pick(entry, ['employmentType', 'type', 'commitment']),
          workplaceTypeRaw: pick(entry, ['workplaceType', 'remoteType']),
          department: pick(entry, DEPT_KEYS),
          structuredSalary: null,
          postedAt: pick(entry, DATE_KEYS),
          applyUrl: url,
          sourceUrl: url,
          metros: context.metros,
          raw: entry,
        }),
      );
    }

    return jobs;
  },
};

function extractEntries(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.map((e) => asRecord(e)).filter((e): e is Record<string, unknown> => e !== null);
  }
  const root = asRecord(payload);
  if (!root) return [];

  for (const key of ARRAY_KEYS) {
    const candidate = asArray(root[key]);
    if (candidate.length > 0) {
      return candidate
        .map((e) => asRecord(e))
        .filter((e): e is Record<string, unknown> => e !== null);
    }
  }
  // Some feeds nest one level deeper, e.g. { data: { jobs: [...] } }.
  for (const value of Object.values(root)) {
    const nested = asRecord(value);
    if (!nested) continue;
    for (const key of ARRAY_KEYS) {
      const candidate = asArray(nested[key]);
      if (candidate.length > 0) {
        return candidate
          .map((e) => asRecord(e))
          .filter((e): e is Record<string, unknown> => e !== null);
      }
    }
  }
  return [];
}

/** Read the first present key, including one level of nesting under `.name`. */
function pick(entry: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const direct = asString(entry[key]);
    if (direct) return direct;
    const nested = asRecord(entry[key]);
    if (nested) {
      const name = asString(nested.name) ?? asString(nested.text) ?? asString(nested.label);
      if (name) return name;
    }
  }
  return null;
}
