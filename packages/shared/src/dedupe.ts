import type { NormalizedJob } from './types/job.js';
import { normalizeText, normalizeTitle } from './util/text.js';
import { shortHash } from './util/hash.js';

/**
 * A fingerprint of the description body, used to spot the same posting
 * appearing under different ids or on different boards.
 *
 * Only the first stretch of normalised text is hashed: the tail of a job ad is
 * benefits and EEO boilerplate that differs between listings of the same role,
 * while the opening paragraphs are what actually identify it.
 */
export function contentHash(
  job: Pick<NormalizedJob, 'title' | 'employerName' | 'descriptionText'>,
): string {
  const body = normalizeText(job.descriptionText).slice(0, 2000);
  return shortHash(`${normalizeText(job.employerName)}::${normalizeTitle(job.title)}::${body}`, 24);
}

/**
 * The key that decides whether two records are the same opportunity.
 *
 * Company + normalised title + a coarse location is the combination that holds
 * up in practice: the same role is frequently listed with a different external
 * id on two boards, so the id alone is not enough, and title alone would
 * wrongly merge the same title in different cities.
 */
export function dedupeKey(
  job: Pick<NormalizedJob, 'employerName' | 'title' | 'locations' | 'remoteType'>,
): string {
  const company = normalizeText(job.employerName);
  const title = normalizeTitle(job.title);
  const location = coarseLocation(job);
  return shortHash(`${company}::${title}::${location}`, 24);
}

function coarseLocation(job: Pick<NormalizedJob, 'locations' | 'remoteType'>): string {
  if (job.remoteType === 'remote') return 'remote';
  const first = job.locations.find((l) => l.city) ?? job.locations[0];
  if (!first) return 'unspecified';
  if (first.city && first.stateCode) return normalizeText(`${first.city} ${first.stateCode}`);
  if (first.stateCode) return normalizeText(first.stateCode);
  return normalizeText(first.raw).slice(0, 40);
}

/** Provider + external id — an exact identity within a single source. */
export function sourceKey(job: Pick<NormalizedJob, 'provider' | 'externalId'>): string {
  return `${job.provider}:${job.externalId}`;
}

export interface DuplicateCandidate {
  id: number;
  dedupeKey: string;
  contentHash: string;
  applyUrl: string;
  provider: string;
  externalId: string;
}

/**
 * Decide whether an incoming job is a duplicate of an existing record.
 *
 * Checked strongest-first: same source id, then identical content, then the
 * company/title/location key, then an identical apply URL (which different
 * providers can both point at when a company syndicates its board).
 */
export function findDuplicate(
  incoming: {
    dedupeKey: string;
    contentHash: string;
    applyUrl: string;
    provider: string;
    externalId: string;
  },
  existing: DuplicateCandidate[],
): DuplicateCandidate | null {
  const bySource = existing.find(
    (e) => e.provider === incoming.provider && e.externalId === incoming.externalId,
  );
  if (bySource) return bySource;

  const byContent = existing.find((e) => e.contentHash === incoming.contentHash);
  if (byContent) return byContent;

  const byKey = existing.find((e) => e.dedupeKey === incoming.dedupeKey);
  if (byKey) return byKey;

  const normalizedUrl = normalizeUrl(incoming.applyUrl);
  if (normalizedUrl) {
    const byUrl = existing.find((e) => normalizeUrl(e.applyUrl) === normalizedUrl);
    if (byUrl) return byUrl;
  }

  return null;
}

/** Strip tracking parameters and trailing slashes so URLs compare meaningfully. */
export function normalizeUrl(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    const stripped = new URLSearchParams();
    for (const [key, value] of parsed.searchParams) {
      if (/^(utm_|gh_src|source|ref|referrer|lever-origin|ashby_jid$)/i.test(key)) continue;
      stripped.append(key, value);
    }
    parsed.search = stripped.toString();
    let out = parsed.toString().toLowerCase();
    if (out.endsWith('/')) out = out.slice(0, -1);
    return out;
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, '');
  }
}
