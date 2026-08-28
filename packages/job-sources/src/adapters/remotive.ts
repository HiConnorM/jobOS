import type { NormalizedJob, SourceConfig } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import { parseSalaryFromText } from '@jobos/matching';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asRecord, asString } from '../types.js';
import { normalizeJob } from '../normalize.js';

const BASE = 'https://remotive.com/api/remote-jobs';

/**
 * Remotive asks for at most four requests a day. The scheduler enforces this
 * floor, so a global "every hour" setting cannot override it.
 */
export const REMOTIVE_MIN_INTERVAL_MINUTES = 6 * 60;

export const REMOTIVE_ATTRIBUTION = {
  text: 'Jobs via Remotive',
  url: 'https://remotive.com',
};

/**
 * Remotive's public API.
 *
 * Two of their stated terms shape this adapter:
 *
 *  - Requests should be a few times a day, not hourly. Enforced by
 *    `minScanIntervalMinutes` on the source config.
 *  - Their listings are **delayed by 24 hours** on purpose, so that jobs get
 *    attributed to Remotive elsewhere. That means a Remotive record is never
 *    evidence that an employer's own posting is stale — which is exactly why
 *    canonical promotion is decided by source priority and never by recency.
 */
export const remotiveAdapter: JobSourceAdapter = {
  id: 'remotive',
  label: 'Remotive',
  identifierHint: 'Category slug, e.g. software-dev, or "all"',

  canHandle: (source) => source.provider === 'remotive',

  endpointFor: (identifier) =>
    identifier && identifier !== 'all'
      ? `${BASE}?category=${encodeURIComponent(identifier)}`
      : BASE,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = remotiveAdapter.endpointFor(source.identifier);
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const root = asRecord(payload);
    if (!root) throw new AppError('SOURCE_PARSE', 'Remotive response was not an object');

    const jobs: NormalizedJob[] = [];

    for (const entry of asArray(root.jobs)) {
      const job = asRecord(entry);
      if (!job) continue;

      const id = asString(job.id);
      const title = asString(job.title);
      const employer = asString(job.company_name);
      const url = asString(job.url);
      if (!id || !title || !employer || !url) continue;

      const tags = asArray(job.tags)
        .map((t) => asString(t))
        .filter((t): t is string => Boolean(t))
        .slice(0, 25);

      // `salary` is free text like "$70,000 - $90,000" and is often absent.
      const salaryText = asString(job.salary);

      jobs.push(
        normalizeJob({
          provider: 'remotive',
          externalId: `remotive-${id}`,
          employerName: employer,
          sourceIdentifier: source.identifier,
          title,
          descriptionHtml: asString(job.description),
          locationRaw: asString(job.candidate_required_location),
          employmentTypeRaw: asString(job.job_type),
          workplaceTypeRaw: 'remote',
          providerIsRemote: true,
          structuredSalary: salaryText
            ? parseSalaryFromText(salaryText, { requireSalaryContext: false })
            : null,
          postedAt: asString(job.publication_date),
          applyUrl: url,
          sourceUrl: url,
          department: asString(job.category),
          metros: context.metros,
          priority: SOURCE_PRIORITY.CURATED_BOARD,
          tags,
          raw: job,
        }),
      );
    }

    return jobs;
  },
};
