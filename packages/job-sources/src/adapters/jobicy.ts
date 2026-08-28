import type { NormalizedJob, SalaryPeriod, SourceConfig } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import { buildStructuredSalary } from '@jobos/matching';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asNumber, asRecord, asString } from '../types.js';
import { normalizeJob } from '../normalize.js';

const BASE = 'https://jobicy.com/api/v2/remote-jobs';

export const JOBICY_ATTRIBUTION = {
  text: 'Jobs via Jobicy',
  url: 'https://jobicy.com',
};

/**
 * Jobicy's public v2 API. No key required.
 *
 * Their stated terms ask that Jobicy be credited with a direct link and that
 * application buttons go to the job URL they supply — so `applyUrl` stays on
 * their listing rather than being rewritten to a guessed employer form. If the
 * employer's own ATS is configured, that posting wins on priority and supplies
 * the direct application URL through the normal promotion path.
 *
 * The identifier is a query string, so a source can be scoped without code
 * changes: `geo=usa&industry=engineering`.
 */
export const jobicyAdapter: JobSourceAdapter = {
  id: 'jobicy',
  label: 'Jobicy',
  identifierHint: 'Query, e.g. geo=usa&industry=engineering (or "all")',

  canHandle: (source) => source.provider === 'jobicy',

  endpointFor: (identifier) => {
    const query = identifier && identifier !== 'all' ? identifier.replace(/^\?/, '') : '';
    // 50 is Jobicy's documented maximum per request.
    return query ? `${BASE}?count=50&${query}` : `${BASE}?count=50`;
  },

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = jobicyAdapter.endpointFor(source.identifier);
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const root = asRecord(payload);
    if (!root) throw new AppError('SOURCE_PARSE', 'Jobicy response was not an object');

    const jobs: NormalizedJob[] = [];

    for (const entry of asArray(root.jobs)) {
      const job = asRecord(entry);
      if (!job) continue;

      const id = asString(job.id);
      const title = asString(job.jobTitle);
      const employer = asString(job.companyName);
      const url = asString(job.url);
      if (!id || !title || !employer || !url) continue;

      const industries = asArray(job.jobIndustry)
        .map((v) => asString(v))
        .filter((v): v is string => Boolean(v));
      const types = asArray(job.jobType)
        .map((v) => asString(v))
        .filter((v): v is string => Boolean(v));

      jobs.push(
        normalizeJob({
          provider: 'jobicy',
          externalId: `jobicy-${id}`,
          employerName: employer,
          sourceIdentifier: source.identifier,
          title,
          descriptionHtml: asString(job.jobDescription) ?? asString(job.jobExcerpt),
          // jobGeo is a region such as "USA" or "Anywhere".
          locationRaw: normalizeGeo(asString(job.jobGeo)),
          employmentTypeRaw: types[0] ?? null,
          workplaceTypeRaw: 'remote',
          providerIsRemote: true,
          structuredSalary: extractSalary(job),
          postedAt: asString(job.pubDate),
          applyUrl: url,
          sourceUrl: url,
          department: industries[0] ?? null,
          metros: context.metros,
          priority: SOURCE_PRIORITY.AGGREGATE_BOARD,
          tags: [
            ...industries,
            ...types,
            ...(asString(job.jobLevel) ? [asString(job.jobLevel)!] : []),
          ],
          raw: job,
        }),
      );
    }

    return jobs;
  },
};

/**
 * Jobicy publishes a currency and period, so its salaries can be trusted where
 * they are complete — unlike boards that emit bare numbers. A non-USD figure
 * is still recorded and displayed, and the scorer declines to compare it to a
 * dollar target.
 */
function extractSalary(job: Record<string, unknown>): ReturnType<typeof buildStructuredSalary> {
  const min = asNumber(job.salaryMin);
  const max = asNumber(job.salaryMax);
  if (min === null && max === null) return null;

  return buildStructuredSalary({
    min,
    max,
    currency: asString(job.salaryCurrency) ?? 'USD',
    period: normalizePeriod(asString(job.salaryPeriod)),
    raw: null,
  });
}

function normalizePeriod(value: string | null): SalaryPeriod {
  if (!value) return 'year';
  const v = value.toLowerCase();
  if (v.startsWith('hour')) return 'hour';
  if (v.startsWith('day') || v === 'daily') return 'day';
  if (v.startsWith('week')) return 'week';
  if (v.startsWith('month')) return 'month';
  if (v.startsWith('year') || v === 'yearly' || v === 'annual') return 'year';
  return 'year';
}

/** "Anywhere" carries no geographic meaning; a country or region does. */
function normalizeGeo(geo: string | null): string | null {
  if (!geo) return null;
  const trimmed = geo.trim();
  if (/^anywhere$/i.test(trimmed)) return 'Remote';
  if (/^(usa|united states)$/i.test(trimmed)) return 'Remote (US)';
  return `Remote (${trimmed})`;
}
