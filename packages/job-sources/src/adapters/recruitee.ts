import type { SourceConfig, NormalizedJob } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asRecord, asString } from '../types.js';
import { joinLocations, normalizeJob } from '../normalize.js';

/**
 * Recruitee public offer feeds. Each customer is served from their own
 * subdomain rather than a shared API host.
 */
export const recruiteeAdapter: JobSourceAdapter = {
  id: 'recruitee',
  label: 'Recruitee',
  identifierHint: 'Subdomain from <slug>.recruitee.com',

  canHandle: (source) => source.provider === 'recruitee',

  endpointFor: (identifier) =>
    `https://${encodeURIComponent(identifier)}.recruitee.com/api/offers/`,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = recruiteeAdapter.endpointFor(source.identifier);
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const root = asRecord(payload);
    if (!root) throw new AppError('SOURCE_PARSE', 'Recruitee response was not an object');

    const jobs: NormalizedJob[] = [];
    for (const entry of asArray(root.offers)) {
      const job = asRecord(entry);
      if (!job) continue;

      const id = asString(job.id);
      const title = asString(job.title);
      if (!id || !title) continue;

      const careersUrl =
        asString(job.careers_url) ??
        asString(job.careers_apply_url) ??
        `https://${source.identifier}.recruitee.com/o/${asString(job.slug) ?? id}`;

      const descriptionHtml = [asString(job.description), asString(job.requirements)]
        .filter((s): s is string => Boolean(s))
        .join('\n');

      const country = asString(job.country_code);

      jobs.push(
        normalizeJob({
          provider: 'recruitee',
          externalId: id,
          employerName: asString(job.company_name) ?? source.name,
          sourceIdentifier: source.identifier,
          priority: SOURCE_PRIORITY.EMPLOYER_ATS,
          title,
          descriptionHtml: descriptionHtml || null,
          locationRaw: joinLocations([
            asString(job.location),
            [asString(job.city), asString(job.state_code)].filter(Boolean).join(', ') || null,
            country && country.toUpperCase() !== 'US' ? country : null,
            asString(job.remote) === 'true' ? 'Remote' : null,
          ]),
          employmentTypeRaw: asString(job.employment_type_code) ?? asString(job.employment_type),
          workplaceTypeRaw: asString(job.remote_option),
          department: asString(job.department),
          structuredSalary: null,
          postedAt: asString(job.published_at) ?? asString(job.created_at),
          applyUrl: asString(job.careers_apply_url) ?? careersUrl,
          sourceUrl: careersUrl,
          metros: context.metros,
          raw: job,
        }),
      );
    }

    return jobs;
  },
};
