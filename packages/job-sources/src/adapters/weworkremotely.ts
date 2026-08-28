import type { NormalizedJob, SourceConfig } from '@jobos/shared';
import { SOURCE_PRIORITY } from '@jobos/shared';
import type { FetchContext, JobSourceAdapter } from '../types.js';
import { normalizeJob } from '../normalize.js';
import { extractFeedFields, parseFeed, type FeedMapping } from '../feeds/rss.js';

const BASE = 'https://weworkremotely.com';

/**
 * The categories worth scanning, in the order they are most likely to matter.
 *
 * The all-jobs feed already contains every posting, so the category feeds are
 * only useful for the category label they attach. They are offered as separate
 * configurable sources rather than fetched together, and cross-feed duplicates
 * collapse onto one canonical job by the usual rules.
 */
export const WWR_FEEDS: { id: string; label: string; path: string }[] = [
  { id: 'all', label: 'All jobs', path: '/remote-jobs.rss' },
  { id: 'programming', label: 'Programming', path: '/categories/remote-programming-jobs.rss' },
  {
    id: 'full-stack',
    label: 'Full-Stack Programming',
    path: '/categories/remote-full-stack-programming-jobs.rss',
  },
  {
    id: 'back-end',
    label: 'Back-End Programming',
    path: '/categories/remote-back-end-programming-jobs.rss',
  },
  { id: 'devops', label: 'DevOps & Sysadmin', path: '/categories/remote-devops-sysadmin-jobs.rss' },
];

/**
 * We Work Remotely publishes the employer as a title prefix — "Toptal: Tech
 * Lead" — with no separate company element. Splitting on the first colon is
 * the only way to recover it, and getting it right is what keeps a WWR job
 * deduplicating against the same role on the employer's own board.
 */
const WWR_MAPPING: FeedMapping = {
  employerFields: ['company'],
  titlePattern: /^(?<employer>[^:]{2,60}):\s*(?<title>.+)$/,
  locationFields: ['region'],
  tagFields: ['category'],
};

export const WWR_ATTRIBUTION = {
  text: 'Jobs via We Work Remotely',
  url: 'https://weworkremotely.com',
};

export const weWorkRemotelyAdapter: JobSourceAdapter = {
  id: 'weworkremotely',
  label: 'We Work Remotely',
  identifierHint: 'Feed id: all, programming, full-stack, back-end, or devops',

  canHandle: (source) => source.provider === 'weworkremotely',

  endpointFor: (identifier) => {
    const feed = WWR_FEEDS.find((f) => f.id === identifier);
    // An unknown identifier is treated as a literal path, so a category feed
    // added later needs no code change.
    return feed
      ? `${BASE}${feed.path}`
      : `${BASE}${identifier.startsWith('/') ? identifier : `/${identifier}`}`;
  },

  async fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]> {
    const url = weWorkRemotelyAdapter.endpointFor(source.identifier);
    const xml = await context.http.fetchText(url, {
      ...(context.signal ? { signal: context.signal } : {}),
      ...(context.immediate ? { immediate: true } : {}),
    });

    const feed = parseFeed(xml);
    const jobs: NormalizedJob[] = [];

    for (const item of feed.items) {
      const fields = extractFeedFields(item, WWR_MAPPING);
      // Without an employer the posting cannot be deduplicated or attributed,
      // so it is skipped rather than filed under a guessed name.
      if (!fields.employerName) continue;

      jobs.push(
        normalizeJob({
          provider: 'weworkremotely',
          externalId: `wwr-${slugFromUrl(item.link) ?? item.id}`,
          employerName: fields.employerName,
          sourceIdentifier: source.identifier,
          title: fields.title,
          descriptionHtml: item.description,
          locationRaw: fields.location,
          employmentTypeRaw:
            fields.tags.find((t) => /full-time|part-time|contract/i.test(t)) ?? null,
          workplaceTypeRaw: 'remote',
          providerIsRemote: true,
          structuredSalary: null,
          postedAt: item.publishedAt,
          // WWR asks that links point back to their listing.
          applyUrl: item.link,
          sourceUrl: item.link,
          metros: context.metros,
          priority: SOURCE_PRIORITY.CURATED_BOARD,
          tags: fields.tags,
          raw: item.raw,
        }),
      );
    }

    return jobs;
  },
};

/**
 * The slug is stable across the all-jobs and category feeds, while the guid is
 * not always. Using it means the same posting seen through two WWR feeds
 * resolves to one occurrence rather than two.
 */
function slugFromUrl(url: string): string | null {
  const match = /\/remote-jobs\/([^/?#]+)/.exec(url);
  return match?.[1] ?? null;
}
