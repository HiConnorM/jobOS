import type { SourceConfig, NormalizedJob } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asBoolean, asRecord, asString } from '../types.js';
import { joinLocations, normalizeJob } from '../normalize.js';

const BASE = 'https://apply.workable.com/api/v1/widget/accounts';

/**
 * Workable public job widgets.
 *
 * `details=true` returns the full description inline, so unlike SmartRecruiters
 * this is a single request per company.
 */
export const workableAdapter: JobSourceAdapter = {
  id: 'workable',
  label: 'Workable',
  identifierHint: 'Account slug from apply.workable.com/<slug>',

  canHandle: (source) => source.provider === 'workable',

  endpointFor: (identifier) => `${BASE}/${encodeURIComponent(identifier)}?details=true`,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = workableAdapter.endpointFor(source.identifier);
    const payload = await context.http.fetchJson<unknown>(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const root = asRecord(payload);
    if (!root) throw new AppError('SOURCE_PARSE', 'Workable response was not an object');

    const companyName = asString(root.name) ?? source.name;
    const jobs: NormalizedJob[] = [];

    for (const entry of asArray(root.jobs)) {
      const job = asRecord(entry);
      if (!job) continue;

      const shortcode = asString(job.shortcode) ?? asString(job.id);
      const title = asString(job.title);
      if (!shortcode || !title) continue;

      const applyUrl =
        asString(job.application_url) ??
        asString(job.url) ??
        `https://apply.workable.com/${source.identifier}/j/${shortcode}/`;

      const descriptionHtml = [
        asString(job.description),
        asString(job.requirements),
        asString(job.benefits),
      ]
        .filter((s): s is string => Boolean(s))
        .join('\n');

      const isRemote = asBoolean(job.telecommuting);

      jobs.push(
        normalizeJob({
          provider: 'workable',
          externalId: shortcode,
          employerName: companyName,
          sourceIdentifier: source.identifier,
          priority: SOURCE_PRIORITY.EMPLOYER_ATS,
          title,
          descriptionHtml: descriptionHtml || null,
          locationRaw: joinLocations([
            [asString(job.city), asString(job.state)].filter(Boolean).join(', ') ||
              asString(job.location) ||
              null,
            asString(job.country)?.toUpperCase() === 'UNITED STATES' ? null : asString(job.country),
            isRemote ? 'Remote' : null,
          ]),
          employmentTypeRaw: asString(job.employment_type) ?? asString(job.type),
          workplaceTypeRaw: isRemote ? 'remote' : null,
          providerIsRemote: isRemote,
          department: asString(job.department),
          structuredSalary: null,
          postedAt: asString(job.published_on) ?? asString(job.created_at),
          applyUrl,
          sourceUrl: asString(job.url) ?? applyUrl,
          metros: context.metros,
          raw: job,
        }),
      );
    }

    return jobs;
  },
};
