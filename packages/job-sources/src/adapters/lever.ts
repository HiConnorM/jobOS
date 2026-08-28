import type { SourceConfig, NormalizedJob } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asRecord, asString } from '../types.js';
import { joinLocations, normalizeJob } from '../normalize.js';

const BASE = 'https://api.lever.co/v0/postings';

/**
 * Lever public postings.
 *
 * Lever publishes no structured compensation at all — US pay ranges appear as
 * prose inside `additionalPlain`. That text is deliberately appended to the
 * description so the shared salary parser can find it; without it, most Lever
 * jobs would score as "no published compensation" despite stating a range.
 */
export const leverAdapter: JobSourceAdapter = {
  id: 'lever',
  label: 'Lever',
  identifierHint: 'Board slug from jobs.lever.co/<slug>',

  canHandle: (source) => source.provider === 'lever',

  endpointFor: (identifier) => `${BASE}/${encodeURIComponent(identifier)}?mode=json`,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = leverAdapter.endpointFor(source.identifier);
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    if (!Array.isArray(payload)) {
      throw new AppError('SOURCE_PARSE', 'Lever response was not an array of postings');
    }

    const jobs: NormalizedJob[] = [];
    for (const entry of payload) {
      const job = asRecord(entry);
      if (!job) continue;

      const id = asString(job.id);
      const title = asString(job.text);
      const hostedUrl = asString(job.hostedUrl);
      if (!id || !title || !hostedUrl) continue;

      const categories = asRecord(job.categories) ?? {};
      const allLocations = asArray(categories.allLocations)
        .map((l) => asString(l))
        .filter((l): l is string => Boolean(l));

      // Lever splits a posting across several fields; the requirement bullets
      // in `lists` carry most of the skill signal and must not be dropped.
      const listBlocks = asArray(job.lists)
        .map((item) => {
          const list = asRecord(item);
          if (!list) return null;
          const heading = asString(list.text) ?? '';
          const content = asString(list.content) ?? '';
          return `<h3>${heading}</h3>${content}`;
        })
        .filter((s): s is string => Boolean(s))
        .join('\n');

      const descriptionHtml = [
        asString(job.description) ?? '',
        listBlocks,
        asString(job.additional) ?? '',
      ]
        .filter(Boolean)
        .join('\n');

      const descriptionPlain = [
        asString(job.descriptionPlain) ?? '',
        stripTags(listBlocks),
        asString(job.additionalPlain) ?? '',
      ]
        .filter(Boolean)
        .join('\n\n');

      jobs.push(
        normalizeJob({
          provider: 'lever',
          externalId: id,
          employerName: source.name,
          sourceIdentifier: source.identifier,
          priority: SOURCE_PRIORITY.EMPLOYER_ATS,
          title,
          descriptionHtml: descriptionHtml || null,
          descriptionPlain: descriptionPlain || null,
          locationRaw: joinLocations([asString(categories.location), ...allLocations]),
          employmentTypeRaw: asString(categories.commitment),
          workplaceTypeRaw: asString(job.workplaceType),
          department: asString(categories.department),
          team: asString(categories.team),
          structuredSalary: null,
          postedAt: asString(job.createdAt),
          applyUrl: asString(job.applyUrl) ?? `${hostedUrl}/apply`,
          sourceUrl: hostedUrl,
          metros: context.metros,
          raw: job,
        }),
      );
    }

    return jobs;
  },
};

function stripTags(html: string): string {
  return html
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}
