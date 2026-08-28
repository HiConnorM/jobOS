import type { NormalizedJob, SalaryPeriod, SourceConfig } from '@jobos/shared';
import { AppError, SOURCE_PRIORITY } from '@jobos/shared';
import { buildStructuredSalary } from '@jobos/matching';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { asArray, asNumber, asRecord, asString } from '../types.js';
import { normalizeJob } from '../normalize.js';

const BASE = 'https://data.usajobs.gov/api/search';

export const USAJOBS_ATTRIBUTION = {
  text: 'Federal jobs via USAJOBS',
  url: 'https://www.usajobs.gov',
};

/**
 * Occupational series worth searching for a software engineer.
 *
 * 2210 is IT Management, which covers most federal software roles; 1550 is
 * Computer Science; 0854 is Computer Engineering. Searching by series rather
 * than keywords is far more precise than free text against federal titles.
 */
export const USAJOBS_SERIES = ['2210', '1550', '0854'];

/**
 * USAJOBS — the official system of record for US federal hiring.
 *
 * Optional: it needs a free API key, and JobOS is fully functional without one.
 * The key and registration email are stored in local settings and sent only to
 * data.usajobs.gov.
 *
 * Priority sits just below an employer ATS and above every aggregate board:
 * this *is* the government's own posting, so its description and application
 * link are authoritative.
 */
export const usaJobsAdapter: JobSourceAdapter = {
  id: 'usajobs',
  label: 'USAJOBS',
  identifierHint: 'Keyword or location, e.g. "software engineer" or "Remote"',

  canHandle: (source) => source.provider === 'usajobs',

  endpointFor: (identifier) => `${BASE}?${buildQuery(identifier, {}).toString()}`,

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const credentials = context.credentials?.usajobs;
    if (!credentials?.apiKey || !credentials.email) {
      throw new AppError(
        'VALIDATION',
        'USAJOBS needs a free API key and registration email. Add them in Settings, or disable this source.',
      );
    }

    const url = `${BASE}?${buildQuery(source.identifier, source.config).toString()}`;
    const payload = await context.http.fetchJson<unknown>(url, {
      headers: {
        // USAJOBS authenticates with these three headers.
        'Authorization-Key': credentials.apiKey,
        'User-Agent': credentials.email,
        Host: 'data.usajobs.gov',
      },
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const result = asRecord(asRecord(payload)?.SearchResult);
    if (!result) throw new AppError('SOURCE_PARSE', 'USAJOBS response had no SearchResult');

    const jobs: NormalizedJob[] = [];

    for (const entry of asArray(result.SearchResultItems)) {
      const item = asRecord(asRecord(entry)?.MatchedObjectDescriptor);
      const controlNumber = asString(asRecord(entry)?.MatchedObjectId);
      if (!item || !controlNumber) continue;

      const title = asString(item.PositionTitle);
      const employer = asString(item.OrganizationName) ?? asString(item.DepartmentName);
      const applyUrl =
        asString(item.ApplyURI ? asArray(item.ApplyURI)[0] : null) ?? asString(item.PositionURI);
      if (!title || !employer || !applyUrl) continue;

      const remuneration = asRecord(asArray(item.PositionRemuneration)[0]);
      const details = asRecord(item.UserArea) ?? {};
      const detail = asRecord(details.Details) ?? {};

      jobs.push(
        normalizeJob({
          provider: 'usajobs',
          externalId: `usajobs-${controlNumber}`,
          // The hiring agency is the employer; USAJOBS is the source.
          employerName: employer,
          employerCareerUrl: 'https://www.usajobs.gov',
          sourceIdentifier: source.identifier,
          title,
          descriptionHtml: buildDescription(item, detail),
          locationRaw: buildLocations(item),
          employmentTypeRaw: asString(
            asArray(item.PositionSchedule)[0]
              ? asRecord(asArray(item.PositionSchedule)[0])?.Name
              : null,
          ),
          workplaceTypeRaw: asString(detail.TeleworkEligible) === 'true' ? null : null,
          structuredSalary: extractSalary(remuneration),
          postedAt: asString(item.PublicationStartDate),
          applyUrl,
          sourceUrl: asString(item.PositionURI) ?? applyUrl,
          department: asString(item.DepartmentName),
          metros: context.metros,
          priority: SOURCE_PRIORITY.OFFICIAL_GOVERNMENT,
          tags: asArray(item.JobCategory)
            .map((c) => asString(asRecord(c)?.Name))
            .filter((c): c is string => Boolean(c)),
          raw: item,
        }),
      );
    }

    return jobs;
  },
};

function buildQuery(identifier: string, config: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams();
  // 500 is the documented maximum page size.
  params.set('ResultsPerPage', '250');

  const series = Array.isArray(config.series) ? (config.series as string[]) : USAJOBS_SERIES;
  params.set('JobCategoryCode', series.join(';'));

  if (identifier && identifier !== 'all') {
    // A location filter and a keyword search use different parameters.
    if (/^remote$/i.test(identifier)) params.set('RemoteIndicator', 'True');
    else if (identifier.includes(',')) params.set('LocationName', identifier);
    else params.set('Keyword', identifier);
  }

  return params;
}

function buildLocations(item: Record<string, unknown>): string | null {
  const locations = asArray(item.PositionLocation)
    .map((l) => asString(asRecord(l)?.LocationName))
    .filter((l): l is string => Boolean(l));
  const unique = [...new Set(locations)].slice(0, 8);
  return unique.length > 0 ? unique.join('; ') : asString(item.PositionLocationDisplay);
}

function buildDescription(
  item: Record<string, unknown>,
  detail: Record<string, unknown>,
): string | null {
  const parts = [
    asString(item.QualificationSummary),
    asString(detail.JobSummary),
    asString(detail.MajorDuties ? asArray(detail.MajorDuties).join('\n') : null),
    asString(detail.Requirements),
    asString(detail.Evaluations),
  ].filter((p): p is string => Boolean(p));
  return parts.length > 0 ? parts.join('\n\n') : null;
}

function extractSalary(
  remuneration: Record<string, unknown> | null,
): ReturnType<typeof buildStructuredSalary> {
  if (!remuneration) return null;
  const min = asNumber(remuneration.MinimumRange);
  const max = asNumber(remuneration.MaximumRange);
  if (min === null && max === null) return null;

  return buildStructuredSalary({
    min,
    max,
    currency: 'USD',
    period: normalizeRate(asString(remuneration.RateIntervalCode)),
    raw: asString(remuneration.Description),
  });
}

/** USAJOBS rate interval codes: PA per annum, PH per hour, and so on. */
function normalizeRate(code: string | null): SalaryPeriod {
  switch ((code ?? '').toUpperCase()) {
    case 'PH':
      return 'hour';
    case 'PD':
      return 'day';
    case 'PW':
      return 'week';
    case 'PM':
      return 'month';
    case 'PA':
    case 'PY':
      return 'year';
    default:
      return 'year';
  }
}
