import type { NormalizedJob, SourceConfig } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import { buildStructuredSalary } from '@jobos/matching';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asNumber, asRecord, asString } from '../types.js';
import { normalizeJob } from '../normalize.js';

const ENDPOINT = 'https://remoteok.com/api';

/**
 * Remote OK — a board-wide source.
 *
 * The employer comes from each posting, not from the source: a Microsoft job
 * found here is Microsoft's, discovered via Remote OK. That distinction is the
 * whole reason the source/employer split exists.
 *
 * Remote OK's API terms require linking back to the Remote OK URL and naming
 * them as the source. The adapter therefore keeps `sourceUrl` pointing at
 * Remote OK, and the attribution is stored on the source config so the UI can
 * display it. Their apply_url is generally the Remote OK page rather than the
 * employer's form, which is exactly why this source sits below employer ATS
 * priority — when the employer's own posting turns up, it takes over.
 */
export const remoteOkAdapter: JobSourceAdapter = {
  id: 'remoteok',
  label: 'Remote OK',
  identifierHint: 'Leave as "api" — Remote OK publishes one board-wide feed',

  canHandle: (source) => source.provider === 'remoteok',

  endpointFor: () => ENDPOINT,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const payload = await context.http.fetchJson<unknown>(ENDPOINT, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    if (!Array.isArray(payload)) {
      throw new AppError('SOURCE_PARSE', 'Remote OK response was not an array');
    }

    const jobs: NormalizedJob[] = [];

    for (const entry of payload) {
      const job = asRecord(entry);
      // The first element is a legal/terms object, not a posting.
      if (!job || job.legal !== undefined) continue;

      const id = asString(job.id);
      const title = asString(job.position);
      const employer = asString(job.company);
      const url = asString(job.url);
      if (!id || !title || !employer || !url) continue;

      const tags = asArray(job.tags)
        .map((t) => asString(t))
        .filter((t): t is string => Boolean(t));

      jobs.push(
        normalizeJob({
          provider: 'remoteok',
          externalId: `remoteok-${id}`,
          employerName: repairMojibake(employer),
          employerDomain: null,
          sourceIdentifier: source.identifier,
          title: repairMojibake(title),
          descriptionHtml: asString(job.description),
          // Remote OK sometimes emits a trailing comma with an empty region.
          locationRaw: cleanLocation(asString(job.location)),
          employmentTypeRaw: null,
          // Every posting on Remote OK is remote by definition.
          workplaceTypeRaw: 'remote',
          providerIsRemote: true,
          structuredSalary: extractSalary(job),
          postedAt: asString(job.date) ?? asString(job.epoch),
          applyUrl: asString(job.apply_url) ?? url,
          sourceUrl: url,
          metros: context.metros,
          priority: SOURCE_PRIORITY.AGGREGATE_BOARD,
          tags,
          raw: job,
        }),
      );
    }

    return jobs;
  },
};

/**
 * Remote OK documents `salary_min`/`salary_max` as annual USD, but publishes
 * values like 30 and 10000 that cannot be annual salaries.
 *
 * Rather than guess whether a small number means hourly or thousands, the
 * figure is offered as annual and the shared plausibility check rejects it if
 * it does not hold up. A wrong salary ranks a job incorrectly, and the
 * description-text parser still has a chance at a real range.
 */
function extractSalary(job: Record<string, unknown>): ReturnType<typeof buildStructuredSalary> {
  const min = asNumber(job.salary_min);
  const max = asNumber(job.salary_max);
  if (min === null && max === null) return null;

  return buildStructuredSalary({
    min,
    max,
    currency: 'USD',
    period: 'year',
    raw: null,
  });
}

function cleanLocation(value: string | null): string | null {
  if (!value) return null;
  const cleaned = value.replace(/,\s*$/, '').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Repair the double-encoded UTF-8 Remote OK occasionally emits, where an em
 * dash arrives as "â€”". Left alone it ends up in job titles and in the
 * dedupe key, so the same role from two sources would not match.
 */
export function repairMojibake(text: string): string {
  if (!/[ÃÂâ][-¿]/.test(text)) return text;
  try {
    const bytes = Uint8Array.from([...text].map((c) => c.charCodeAt(0) & 0xff));
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded;
  } catch {
    // Not actually mis-encoded; leave it exactly as published.
    return text;
  }
}
