import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { childrenNamed, findAll, findChild, parseXml, textOf } from './xml.js';
import type { FeedItem } from './rss.js';
import { extractFeedFields, normalizeFeedDate, parseFeed } from './rss.js';
import { extractJobPostings, locationTextFromJsonLd, workplaceTypeFromJsonLd } from './jsonld.js';

/**
 * Feed-layer tests.
 *
 * These cover the generic readers every RSS, JSON-feed, and JSON-LD source is
 * built on. Getting them right once means a new board usually needs only a
 * mapping rather than a bespoke parser — and it means a hostile feed cannot
 * reach the filesystem or the network through us.
 */

const wwrXml = readFileSync(
  new URL('../../../../tests/fixtures/sources/wwr.xml', import.meta.url),
  'utf8',
);

/** A feed item with everything blank, so each test states only what it needs. */
const item = (overrides: Partial<FeedItem> = {}): FeedItem => ({
  id: 'item-1',
  title: 'Senior Backend Engineer',
  link: 'https://example.com/jobs/1',
  description: '',
  publishedAt: null,
  categories: [],
  author: null,
  raw: {},
  ...overrides,
});

describe('parseXml', () => {
  it('reads nested elements and text', () => {
    const doc = parseXml('<a><b><c>hello</c></b></a>')!;
    expect(textOf(doc, 'c')).toBe('hello');
    expect(findChild(doc, 'b')).not.toBeNull();
  });

  it('decodes the predefined entities and numeric references', () => {
    const doc = parseXml('<t>a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x2014;</t>')!;
    expect(textOf(doc, 't')).toBe('a & b <c> "d" \'e\' —');
  });

  it('keeps CDATA verbatim rather than parsing it as markup', () => {
    const doc = parseXml('<t><![CDATA[<p>Not markup</p>]]></t>')!;
    expect(textOf(doc, 't')).toBe('<p>Not markup</p>');
  });

  it('restores several CDATA blocks to the right elements', () => {
    const doc = parseXml(
      '<channel><item><title><![CDATA[First & Only]]></title>' +
        '<description><![CDATA[<p>Body</p>]]></description></item></channel>',
    )!;
    expect(textOf(doc, 'title')).toBe('First & Only');
    expect(textOf(doc, 'description')).toBe('<p>Body</p>');
  });

  it('keeps text that surrounds a CDATA block', () => {
    const doc = parseXml('<t>before <![CDATA[<b>mid</b>]]> after</t>')!;
    expect(textOf(doc, 't')).toBe('before <b>mid</b> after');
  });

  /**
   * The CDATA placeholder is delimited by NUL, which cannot legally appear in
   * XML. A feed that includes one anyway must not be able to forge a
   * placeholder and pull back unrelated CDATA content.
   */
  it('cannot be tricked by a forged CDATA placeholder', () => {
    const doc = parseXml('<t>\u0000CDATA9999\u0000</t>')!;
    expect(textOf(doc, 't')).not.toContain('undefined');
    expect(textOf(doc, 't')).not.toMatch(/^<p>/);
  });

  it('reads attributes, including on self-closing elements', () => {
    const doc = parseXml('<feed><link rel="self" href="https://example.com/f.xml"/></feed>')!;
    expect(findChild(doc, 'link')!.attrs.href).toBe('https://example.com/f.xml');
  });

  it('strips namespace prefixes from names and attributes', () => {
    const doc = parseXml('<rss><item><dc:creator>Acme</dc:creator></item></rss>')!;
    expect(textOf(doc, 'creator')).toBe('Acme');
  });

  it('returns null rather than throwing on input that is not XML', () => {
    expect(parseXml('not xml at all')).toBeNull();
    expect(parseXml('')).toBeNull();
  });

  /**
   * The XXE guard, and the reason this parser exists at all. A DOCTYPE
   * declaring an external entity must not be resolved: no file read, no network
   * fetch, no expansion. Feeds come from third parties, so this is the single
   * most important property here.
   */
  it('never resolves external entities declared in a DOCTYPE', () => {
    const hostile = `<?xml version="1.0"?>
      <!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
      <rss version="2.0"><channel><item>
        <title>&xxe;</title><link>https://example.com/1</link>
      </item></channel></rss>`;

    const doc = parseXml(hostile)!;
    const title = textOf(doc, 'title') ?? '';
    expect(title).not.toContain('root:');
    expect(title).not.toContain('/bin/');
    // The undeclared entity survives as inert text; it is never expanded.
    expect(title).toBe('&xxe;');
  });

  it('does not expand a billion-laughs entity chain', () => {
    const bomb = `<?xml version="1.0"?>
      <!DOCTYPE lolz [
        <!ENTITY lol "lol">
        <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
        <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
      ]>
      <rss version="2.0"><channel><item>
        <title>&lol3;</title><link>https://example.com/1</link>
      </item></channel></rss>`;

    const doc = parseXml(bomb)!;
    expect((textOf(doc, 'title') ?? '').length).toBeLessThan(100);
  });

  it('strips processing instructions and comments', () => {
    const doc = parseXml('<?xml version="1.0"?><!-- note --><t>value</t>')!;
    expect(textOf(doc, 't')).toBe('value');
  });

  it('tolerates a stray closing tag instead of losing the rest of the document', () => {
    const doc = parseXml('<channel><item><title>A</title></oops></item><item></item></channel>')!;
    expect(childrenNamed(findChild(doc, 'channel')!, 'item').length).toBeGreaterThanOrEqual(1);
  });

  it('finds descendants at any depth with findAll', () => {
    const doc = parseXml('<a><b><c>1</c></b><c>2</c></a>')!;
    expect(findAll(doc, 'c')).toHaveLength(2);
  });
});

describe('parseFeed', () => {
  it('reads a real We Work Remotely RSS feed', () => {
    const feed = parseFeed(wwrXml);
    expect(feed.title).toContain('We Work Remotely');
    expect(feed.items.length).toBeGreaterThan(0);

    const first = feed.items[0]!;
    expect(first.title).toContain('Toptal');
    expect(first.link).toMatch(/^https:\/\/weworkremotely\.com\//);
    // WWR publishes region and category as custom elements.
    expect(first.raw.region).toBeTruthy();
  });

  it('reads Atom as well as RSS', () => {
    const atom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Careers</title>
        <entry>
          <title>Backend Engineer</title>
          <link rel="alternate" href="https://example.com/jobs/1"/>
          <id>tag:example.com,2026:1</id>
          <updated>2026-08-20T00:00:00Z</updated>
          <summary>Build services.</summary>
        </entry>
      </feed>`;

    const feed = parseFeed(atom);
    expect(feed.title).toBe('Careers');
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]!.link).toBe('https://example.com/jobs/1');
    expect(feed.items[0]!.id).toBe('tag:example.com,2026:1');
    expect(feed.items[0]!.publishedAt).toBe('2026-08-20T00:00:00.000Z');
  });

  it('prefers an alternate Atom link over other relations', () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
        <title>Role</title>
        <id>1</id>
        <link rel="edit" href="https://example.com/edit/1"/>
        <link rel="alternate" href="https://example.com/jobs/1"/>
      </entry></feed>`;
    expect(parseFeed(atom).items[0]!.link).toBe('https://example.com/jobs/1');
  });

  it('drops items with no title or id rather than storing a blank posting', () => {
    const rss = `<rss><channel>
      <item><link>https://example.com/1</link></item>
      <item><title>Real Role</title><link>https://example.com/2</link></item>
    </channel></rss>`;
    expect(parseFeed(rss).items).toHaveLength(1);
  });

  /**
   * A malformed feed is a source failure to record against that source, not an
   * exception that should unwind the whole scan — the scanner catches this and
   * keeps going with the other sources.
   */
  it('raises a parse error the scanner can attribute to one source', () => {
    expect(() => parseFeed('not xml at all')).toThrow(/parseable/i);
    expect(() => parseFeed('<html><body>a page</body></html>')).toThrow(/neither RSS nor Atom/i);
  });
});

describe('normalizeFeedDate', () => {
  it('accepts RFC 822 and ISO 8601', () => {
    expect(normalizeFeedDate('Wed, 20 Aug 2026 12:00:00 +0000')).toBe('2026-08-20T12:00:00.000Z');
    expect(normalizeFeedDate('2026-08-20T12:00:00Z')).toBe('2026-08-20T12:00:00.000Z');
  });

  /**
   * A bad date must never become "now": recency is scored, so a wrong date
   * silently promotes a stale posting to the top of the queue.
   */
  it('returns null for junk rather than defaulting to the present', () => {
    expect(normalizeFeedDate('sometime soon')).toBeNull();
    expect(normalizeFeedDate(null)).toBeNull();
    expect(normalizeFeedDate('')).toBeNull();
  });
});

describe('extractFeedFields', () => {
  /**
   * The employer name matters most on a board-wide feed: getting it wrong files
   * every posting under the board itself and breaks dedupe against the
   * employer's own ATS.
   */
  it('splits an employer prefix out of the title', () => {
    const fields = extractFeedFields(
      item({ title: 'Toptal: Tech Lead - Manufacturing Data & AI Platforms' }),
      { titlePattern: /^(?<employer>[^:]+):\s*(?<title>.+)$/ },
    );

    expect(fields.employerName).toBe('Toptal');
    expect(fields.title).toBe('Tech Lead - Manufacturing Data & AI Platforms');
  });

  it('prefers an explicit employer element over the title pattern', () => {
    const fields = extractFeedFields(
      item({ title: 'Wrong: Senior Engineer', raw: { company: 'Acme Corp' } }),
      {
        employerFields: ['company'],
        titlePattern: /^(?<employer>[^:]+):\s*(?<title>.+)$/,
      },
    );
    expect(fields.employerName).toBe('Acme Corp');
  });

  it('leaves the employer null when the feed does not say', () => {
    const fields = extractFeedFields(item({ title: 'Senior Backend Engineer' }), {
      titlePattern: /^(?<employer>[^:]+):\s*(?<title>.+)$/,
    });

    expect(fields.title).toBe('Senior Backend Engineer');
    expect(fields.employerName).toBeNull();
  });

  it('reads location and salary from the elements a mapping names', () => {
    const fields = extractFeedFields(
      item({ raw: { region: 'USA Only', salary: '$150,000 - $190,000' } }),
      { locationFields: ['region'], salaryFields: ['salary'] },
    );
    expect(fields.location).toBe('USA Only');
    expect(fields.salaryText).toBe('$150,000 - $190,000');
  });

  it('keeps categories as tags', () => {
    const fields = extractFeedFields(item({ categories: ['Full-Stack Programming', 'Senior'] }));
    expect(fields.tags).toContain('Full-Stack Programming');
  });
});

describe('extractJobPostings', () => {
  const posting = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    identifier: { '@type': 'PropertyValue', name: 'req', value: 'R-1234' },
    title: 'Senior Backend Engineer',
    description: '<p>Build distributed systems in TypeScript.</p>',
    datePosted: '2026-08-20',
    validThrough: '2026-10-20T00:00:00Z',
    employmentType: 'FULL_TIME',
    directApply: true,
    url: 'https://boards.greenhouse.io/acme/jobs/R-1234',
    hiringOrganization: {
      '@type': 'Organization',
      name: 'Acme Corp',
      sameAs: 'https://acme.com',
    },
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Columbus',
        addressRegion: 'OH',
        addressCountry: 'US',
      },
    },
    baseSalary: {
      '@type': 'MonetaryAmount',
      currency: 'USD',
      value: { '@type': 'QuantitativeValue', minValue: 150000, maxValue: 190000, unitText: 'YEAR' },
    },
  };

  const page = (data: unknown): string =>
    `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head><body></body></html>`;

  it('reads a complete JobPosting', () => {
    const [found] = extractJobPostings(page(posting));
    expect(found!.title).toBe('Senior Backend Engineer');
    expect(found!.identifier).toBe('R-1234');
    expect(found!.employerName).toBe('Acme Corp');
    expect(found!.employerUrl).toBe('https://acme.com');
    expect(found!.directApply).toBe(true);
    expect(found!.url).toBe('https://boards.greenhouse.io/acme/jobs/R-1234');
    expect(found!.salary!.min).toBe(150000);
    expect(found!.salary!.max).toBe(190000);
    expect(found!.salary!.currency).toBe('USD');
    expect(found!.salary!.period).toBe('year');
    expect(locationTextFromJsonLd(found!)).toContain('Columbus');
  });

  it('normalises datePosted to ISO', () => {
    const [found] = extractJobPostings(page(posting));
    expect(found!.datePosted).toMatch(/^2026-08-20T/);
  });

  it('unwraps an @graph, which is how most CMS platforms emit it', () => {
    const found = extractJobPostings(
      page({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage' }, posting] }),
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.title).toBe('Senior Backend Engineer');
  });

  it('reads a top-level array of postings', () => {
    const found = extractJobPostings(page([posting, { ...posting, title: 'Second Role' }]));
    expect(found.map((p) => p.title)).toEqual(['Senior Backend Engineer', 'Second Role']);
  });

  it('accepts @type given as an array', () => {
    const found = extractJobPostings(page({ ...posting, '@type': ['JobPosting', 'Thing'] }));
    expect(found).toHaveLength(1);
  });

  it('handles several script blocks on one page', () => {
    const html = `<html><head>
      <script type="application/ld+json">${JSON.stringify({ '@type': 'Organization', name: 'Acme' })}</script>
      <script type="application/ld+json">${JSON.stringify(posting)}</script>
    </head></html>`;
    expect(extractJobPostings(html)).toHaveLength(1);
  });

  it('ignores a malformed block instead of discarding the whole page', () => {
    const html = `<html><head>
      <script type="application/ld+json">{ not json </script>
      <script type="application/ld+json">${JSON.stringify(posting)}</script>
    </head></html>`;
    expect(extractJobPostings(html)).toHaveLength(1);
  });

  it('returns nothing for a page with no JobPosting markup', () => {
    expect(extractJobPostings('<html><body>No markup here</body></html>')).toEqual([]);
    expect(extractJobPostings('')).toEqual([]);
  });

  it('reads a remote posting with applicant location requirements', () => {
    const [found] = extractJobPostings(
      page({
        ...posting,
        jobLocationType: 'TELECOMMUTE',
        applicantLocationRequirements: { '@type': 'Country', name: 'USA' },
      }),
    );
    expect(workplaceTypeFromJsonLd(found!)).toBe('remote');
    expect(found!.applicantLocationRequirements).toContain('USA');
  });

  /**
   * Observed live on Kaiser Permanente's career pages, which emit the string
   * `"False"`. Reading that as "unknown" would let the URL resolver follow a
   * link the page has explicitly said does not accept applications.
   */
  it('reads directApply written as a string, as real sites emit it', () => {
    expect(extractJobPostings(page({ ...posting, directApply: 'False' }))[0]!.directApply).toBe(
      false,
    );
    expect(extractJobPostings(page({ ...posting, directApply: 'True' }))[0]!.directApply).toBe(
      true,
    );
    expect(
      extractJobPostings(page({ ...posting, directApply: 'maybe' }))[0]!.directApply,
    ).toBeNull();
    expect(
      extractJobPostings(page({ ...posting, directApply: undefined }))[0]!.directApply,
    ).toBeNull();
  });

  it('takes a plain-string identifier as well as a PropertyValue', () => {
    const [found] = extractJobPostings(page({ ...posting, identifier: 'PLAIN-99' }));
    expect(found!.identifier).toBe('PLAIN-99');
  });

  it('keeps a non-USD currency label rather than assuming dollars', () => {
    const [found] = extractJobPostings(
      page({
        ...posting,
        baseSalary: {
          '@type': 'MonetaryAmount',
          currency: 'EUR',
          value: { minValue: 90000, maxValue: 120000, unitText: 'YEAR' },
        },
      }),
    );
    expect(found!.salary!.currency).toBe('EUR');
  });

  it('reads several jobLocation entries', () => {
    const [found] = extractJobPostings(
      page({
        ...posting,
        jobLocation: [
          posting.jobLocation,
          {
            '@type': 'Place',
            address: { addressLocality: 'Austin', addressRegion: 'TX', addressCountry: 'US' },
          },
        ],
      }),
    );
    const text = locationTextFromJsonLd(found!) ?? '';
    expect(text).toContain('Columbus');
    expect(text).toContain('Austin');
  });
});
