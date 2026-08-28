import { AppError } from '@jobos/shared';
import { childrenNamed, findAll, findChild, parseXml, textOf, type XmlNode } from './xml.js';

/**
 * A generic RSS 2.0 / Atom reader for job feeds.
 *
 * One reader serves every feed source. Where a feed encodes the employer in
 * the title ("Backend Engineer at Acme"), the mapping is configured per source
 * rather than hard-coded here — that is what keeps a new RSS board a config
 * entry rather than a new adapter.
 */

export interface FeedItem {
  /** Stable id: the feed's guid where present, else the link. */
  id: string;
  title: string;
  link: string;
  description: string;
  /** ISO-8601, or null when the feed publishes no usable date. */
  publishedAt: string | null;
  categories: string[];
  author: string | null;
  /** Every element under the item, for source-specific extraction. */
  raw: Record<string, string>;
}

export interface ParsedFeed {
  title: string | null;
  link: string | null;
  items: FeedItem[];
}

/**
 * How to pull job fields out of a feed's item shape.
 *
 * Feeds vary enormously in where they put the employer — a custom element, an
 * author field, or embedded in the title. Rather than guessing, each source
 * declares its own mapping.
 */
export interface FeedMapping {
  /** Element names to try, in order, for the employer name. */
  employerFields?: string[];
  /**
   * Pattern with a named `employer` group, applied to the title when no
   * employer field matched. e.g. /^(?<title>.+?) at (?<employer>.+)$/
   */
  titlePattern?: RegExp;
  locationFields?: string[];
  salaryFields?: string[];
  employmentTypeFields?: string[];
  applyUrlFields?: string[];
  /** Categories to treat as tags rather than as a location. */
  tagFields?: string[];
}

export function parseFeed(xml: string): ParsedFeed {
  const doc = parseXml(xml);
  if (!doc) throw new AppError('SOURCE_PARSE', 'Feed was not parseable XML');

  const rss = findChild(doc, 'rss');
  const channel = findChild(doc, 'channel');
  const feed = findChild(doc, 'feed');

  if (channel) return parseRss(channel);
  if (feed) return parseAtom(feed);
  if (rss) throw new AppError('SOURCE_PARSE', 'RSS document has no <channel>');

  throw new AppError('SOURCE_PARSE', 'Document is neither RSS nor Atom');
}

function parseRss(channel: XmlNode): ParsedFeed {
  const items = childrenNamed(channel, 'item').map((item) => {
    const link = textOf(item, 'link') ?? '';
    const guid = textOf(item, 'guid');
    return {
      // A guid is the feed's own stable identity; the link is the fallback.
      id: guid ?? link,
      title: textOf(item, 'title') ?? '',
      link,
      description: textOf(item, 'description') ?? textOf(item, 'encoded') ?? '',
      publishedAt: normalizeFeedDate(textOf(item, 'pubdate') ?? textOf(item, 'date')),
      categories: childrenNamed(item, 'category')
        .map((c) => c.text.trim())
        .filter(Boolean),
      author: textOf(item, 'author') ?? textOf(item, 'creator'),
      raw: collectRaw(item),
    };
  });

  return {
    title: textOf(channel, 'title'),
    link: textOf(channel, 'link'),
    items: items.filter((i) => i.id && i.title),
  };
}

function parseAtom(feed: XmlNode): ParsedFeed {
  const items = childrenNamed(feed, 'entry').map((entry) => {
    // Atom links are attributes, and an entry may carry several.
    const links = findAll(entry, 'link');
    const alternate =
      links.find((l) => (l.attrs.rel ?? 'alternate') === 'alternate' && l.attrs.href) ?? links[0];
    const link = alternate?.attrs.href ?? textOf(entry, 'link') ?? '';

    return {
      id: textOf(entry, 'id') ?? link,
      title: textOf(entry, 'title') ?? '',
      link,
      description: textOf(entry, 'content') ?? textOf(entry, 'summary') ?? '',
      publishedAt: normalizeFeedDate(textOf(entry, 'published') ?? textOf(entry, 'updated')),
      categories: findAll(entry, 'category')
        .map((c) => c.attrs.term ?? c.text.trim())
        .filter(Boolean),
      author: (() => {
        const author = findChild(entry, 'author');
        return author ? (textOf(author, 'name') ?? null) : null;
      })(),
      raw: collectRaw(entry),
    };
  });

  return {
    title: textOf(feed, 'title'),
    link: findAll(feed, 'link')[0]?.attrs.href ?? null,
    items: items.filter((i) => i.id && i.title),
  };
}

/** Flatten an item's direct children into name → text, for custom elements. */
function collectRaw(item: XmlNode): Record<string, string> {
  const raw: Record<string, string> = {};
  for (const child of item.children) {
    const text = child.text.trim();
    if (text && !(child.name in raw)) raw[child.name] = text;
  }
  return raw;
}

/**
 * Normalise a feed date to ISO-8601, or null.
 *
 * A bad date must never become "now": recency is scored, and a wrong date
 * silently promotes a stale posting to the top of the queue.
 */
export function normalizeFeedDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value.trim());
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) return null;
  return date.toISOString();
}

export interface ExtractedFeedFields {
  title: string;
  employerName: string | null;
  location: string | null;
  salaryText: string | null;
  employmentType: string | null;
  applyUrl: string | null;
  tags: string[];
}

/**
 * Apply a mapping to a feed item.
 *
 * Returns nulls where the feed genuinely does not say, rather than guessing —
 * an invented employer name would poison deduplication across every source.
 */
export function extractFeedFields(item: FeedItem, mapping: FeedMapping = {}): ExtractedFeedFields {
  const pick = (fields: string[] | undefined): string | null => {
    for (const field of fields ?? []) {
      const value = item.raw[field.toLowerCase()];
      if (value) return value;
    }
    return null;
  };

  let title = item.title.trim();
  let employerName = pick(mapping.employerFields);

  if (!employerName && mapping.titlePattern) {
    const match = mapping.titlePattern.exec(title);
    if (match?.groups?.employer) {
      employerName = match.groups.employer.trim();
      if (match.groups.title) title = match.groups.title.trim();
    }
  }

  // Many job feeds put the employer in the author field.
  if (!employerName && item.author) employerName = item.author.trim();

  const tags = mapping.tagFields
    ? mapping.tagFields
        .flatMap((f) => (item.raw[f.toLowerCase()] ?? '').split(/\s*,\s*/))
        .filter(Boolean)
    : item.categories;

  return {
    title,
    employerName: employerName && employerName.length > 0 ? employerName : null,
    location: pick(mapping.locationFields),
    salaryText: pick(mapping.salaryFields),
    employmentType: pick(mapping.employmentTypeFields),
    applyUrl: pick(mapping.applyUrlFields),
    tags: [...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, 25),
  };
}
