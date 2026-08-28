import type { SourceConfig, NormalizedJob, SalaryInfo } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import { buildStructuredSalary, periodFromInterval } from '@jobos/matching';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asBoolean, asNumber, asRecord, asString } from '../types.js';
import { joinLocations, normalizeJob } from '../normalize.js';

const BASE = 'https://api.ashbyhq.com/posting-api/job-board';

/**
 * Ashby public job boards.
 *
 * Ashby is the richest of the public feeds: it publishes structured
 * compensation, an explicit workplace type, and secondary locations, so very
 * little has to be inferred from prose here.
 */
export const ashbyAdapter: JobSourceAdapter = {
  id: 'ashby',
  label: 'Ashby',
  identifierHint: 'Board slug from jobs.ashbyhq.com/<slug>',

  canHandle: (source) => source.provider === 'ashby',

  endpointFor: (identifier) => `${BASE}/${encodeURIComponent(identifier)}?includeCompensation=true`,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = ashbyAdapter.endpointFor(source.identifier);
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const root = asRecord(payload);
    if (!root) throw new AppError('SOURCE_PARSE', 'Ashby response was not an object');
    const rawJobs = asArray(root.jobs);

    const jobs: NormalizedJob[] = [];
    for (const entry of rawJobs) {
      const job = asRecord(entry);
      if (!job) continue;

      // Unlisted postings are drafts or internal roles; they are not applyable.
      if (asBoolean(job.isListed) === false) continue;

      const id = asString(job.id);
      const title = asString(job.title);
      const jobUrl = asString(job.jobUrl);
      if (!id || !title || !jobUrl) continue;

      const secondary = asArray(job.secondaryLocations)
        .map((s) => asString(asRecord(s)?.location))
        .filter((s): s is string => Boolean(s));

      jobs.push(
        normalizeJob({
          provider: 'ashby',
          externalId: id,
          employerName: source.name,
          sourceIdentifier: source.identifier,
          priority: SOURCE_PRIORITY.EMPLOYER_ATS,
          title,
          descriptionHtml: asString(job.descriptionHtml),
          descriptionPlain: asString(job.descriptionPlain),
          locationRaw: joinLocations([asString(job.location), ...secondary]),
          employmentTypeRaw: asString(job.employmentType),
          workplaceTypeRaw: asString(job.workplaceType),
          providerIsRemote: asBoolean(job.isRemote),
          department: asString(job.department),
          team: asString(job.team),
          structuredSalary: extractCompensation(job.compensation),
          postedAt: asString(job.publishedAt),
          applyUrl: asString(job.applyUrl) ?? jobUrl,
          sourceUrl: jobUrl,
          metros: context.metros,
          raw: job,
        }),
      );
    }

    return jobs;
  },
};

/**
 * Pull the salary component out of Ashby's compensation object.
 *
 * The tier summary mixes equity, bonus, and salary components; only the
 * `Salary` component is a comparable number, so equity percentages are ignored
 * rather than being mistaken for pay.
 */
function extractCompensation(value: unknown): SalaryInfo | null {
  const compensation = asRecord(value);
  if (!compensation) return null;

  const components = asArray(compensation.summaryComponents);
  for (const entry of components) {
    const component = asRecord(entry);
    if (!component) continue;
    if (asString(component.compensationType) !== 'Salary') continue;

    const min = asNumber(component.minValue);
    const max = asNumber(component.maxValue);
    if (min === null && max === null) continue;

    return buildStructuredSalary({
      min,
      max,
      currency: asString(component.currencyCode) ?? 'USD',
      period: periodFromInterval(asString(component.interval)),
      raw:
        asString(compensation.scrapeableCompensationSalarySummary) ??
        asString(compensation.compensationTierSummary),
    });
  }
  return null;
}
