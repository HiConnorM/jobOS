import type { SourceConfig, NormalizedJob, SalaryInfo } from '@jobos/shared';
import { AppError, decodeHtmlEntities, SOURCE_PRIORITY } from '@jobos/shared';
import { buildStructuredSalary, periodFromInterval } from '@jobos/matching';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asNumber, asRecord, asString } from '../types.js';
import { joinLocations, normalizeJob } from '../normalize.js';

const BASE = 'https://boards-api.greenhouse.io/v1/boards';

/**
 * Greenhouse public job boards.
 *
 * Greenhouse serves its `content` field as HTML-entity-encoded HTML inside a
 * JSON string, so the markup arrives double-escaped and has to be decoded
 * before it is anything but literal `&lt;p&gt;` text.
 */
export const greenhouseAdapter: JobSourceAdapter = {
  id: 'greenhouse',
  label: 'Greenhouse',
  identifierHint: 'Board token from boards.greenhouse.io/<token>',

  canHandle: (source) => source.provider === 'greenhouse',

  endpointFor: (identifier) => `${BASE}/${encodeURIComponent(identifier)}/jobs?content=true`,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = greenhouseAdapter.endpointFor(source.identifier);
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const root = asRecord(payload);
    if (!root) throw new AppError('SOURCE_PARSE', 'Greenhouse response was not an object');

    const jobs: NormalizedJob[] = [];
    for (const entry of asArray(root.jobs)) {
      const job = asRecord(entry);
      if (!job) continue;

      const id = asString(job.id);
      const title = asString(job.title);
      const absoluteUrl = asString(job.absolute_url);
      if (!id || !title || !absoluteUrl) continue;

      const rawContent = asString(job.content) ?? '';
      const descriptionHtml = rawContent ? decodeHtmlEntities(rawContent) : null;

      const officeNames = asArray(job.offices)
        .map((o) => asString(asRecord(o)?.name))
        .filter((s): s is string => Boolean(s && s !== 'US' && s !== 'Global'));
      const locationName = asString(asRecord(job.location)?.name);

      const departments = asArray(job.departments)
        .map((d) => asString(asRecord(d)?.name))
        .filter((s): s is string => Boolean(s));

      jobs.push(
        normalizeJob({
          provider: 'greenhouse',
          externalId: id,
          employerName: asString(job.company_name) ?? source.name,
          sourceIdentifier: source.identifier,
          priority: SOURCE_PRIORITY.EMPLOYER_ATS,
          title,
          descriptionHtml,
          locationRaw: joinLocations([locationName, ...officeNames]),
          employmentTypeRaw: null,
          workplaceTypeRaw: null,
          department: departments[0] ?? null,
          structuredSalary: extractPayRange(job.pay_input_ranges),
          postedAt: asString(job.first_published) ?? asString(job.updated_at),
          applyUrl: absoluteUrl,
          sourceUrl: absoluteUrl,
          metros: context.metros,
          raw: job,
        }),
      );
    }

    return jobs;
  },
};

/** Greenhouse exposes pay ranges only on boards that opted in. */
function extractPayRange(value: unknown): SalaryInfo | null {
  const ranges = asArray(value);
  for (const entry of ranges) {
    const range = asRecord(entry);
    if (!range) continue;
    const min = asNumber(range.min_cents);
    const max = asNumber(range.max_cents);
    if (min === null && max === null) continue;
    return buildStructuredSalary({
      min: min === null ? null : Math.round(min / 100),
      max: max === null ? null : Math.round(max / 100),
      currency: asString(range.currency_type) ?? 'USD',
      period: periodFromInterval(asString(range.pay_period) ?? 'year'),
      raw: asString(range.title),
    });
  }
  return null;
}
