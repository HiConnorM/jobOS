import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { SourceConfig } from '@jobos/shared';
import { DEFAULT_METRO_AREAS, SOURCE_PRIORITY } from '@jobos/shared';
import { remoteOkAdapter, repairMojibake } from './remoteok.js';
import { WWR_FEEDS, weWorkRemotelyAdapter } from './weworkremotely.js';
import { REMOTIVE_MIN_INTERVAL_MINUTES, remotiveAdapter } from './remotive.js';
import { jobicyAdapter } from './jobicy.js';
import { USAJOBS_SERIES, usaJobsAdapter } from './usajobs.js';
import { jsonLdPageAdapter } from './jsonld-page.js';
import { DISCOVERY_SOURCES, discoveryAdapter } from './discovery.js';
import { HttpClient } from '../http.js';
import type { FetchContext } from '../types.js';

/**
 * Aggregator and feed-source adapter tests.
 *
 * Every fixture here was captured from the real public endpoint, so these
 * exercise the shapes the boards actually emit — including the messy ones. No
 * test makes a network request.
 */

const jsonFixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../tests/fixtures/sources/${name}.json`, import.meta.url),
      'utf8',
    ),
  );

const textFixture = (name: string): string =>
  readFileSync(new URL(`../../../../tests/fixtures/sources/${name}`, import.meta.url), 'utf8');

/** A route's response: a body, an HTTP status, or a transport failure. */
type Route =
  | { kind: 'json'; body: unknown }
  | { kind: 'text'; body: string; contentType: string }
  | { kind: 'status'; status: number }
  | { kind: 'networkError'; message: string };

const json = (body: unknown): Route => ({ kind: 'json', body });
const text = (body: string, contentType = 'application/xml'): Route => ({
  kind: 'text',
  body,
  contentType,
});
const httpStatus = (status: number): Route => ({ kind: 'status', status });
const networkError = (message: string): Route => ({ kind: 'networkError', message });

interface Call {
  url: string;
  headers: Record<string, string>;
}

/**
 * A clock whose sleeps resolve instantly but still advance time. Without it the
 * retry tests below would sit through real exponential backoff — several
 * seconds each, for no added confidence.
 */
function fakeClock() {
  let current = 1_700_000_000_000;
  return {
    now: () => current,
    sleep: async (ms: number) => {
      current += ms;
    },
  };
}

function contextWith(routes: Record<string, Route>, calls: Call[] = []): FetchContext {
  const fetchImpl = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    calls.push({ url, headers });

    const key = Object.keys(routes).find((candidate) => url.includes(candidate));
    const route = key ? routes[key]! : httpStatus(404);

    switch (route.kind) {
      case 'json':
        return new Response(JSON.stringify(route.body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      case 'text':
        return new Response(route.body, {
          status: 200,
          headers: { 'content-type': route.contentType },
        });
      case 'status':
        return new Response('error', { status: route.status });
      case 'networkError':
        throw new TypeError(route.message);
    }
  };

  return {
    http: new HttpClient({
      fetchImpl: fetchImpl as typeof fetch,
      requestsPerMinute: 10_000,
      clock: fakeClock(),
    }),
    metros: DEFAULT_METRO_AREAS,
    immediate: true,
  };
}

const source = (overrides: Partial<SourceConfig> = {}): SourceConfig => ({
  id: 1,
  name: 'Remote OK',
  provider: 'remoteok',
  sourceKind: 'aggregate_api',
  identifier: 'api',
  employerId: null,
  enabled: true,
  priority: SOURCE_PRIORITY.AGGREGATE_BOARD,
  scanInterval: null,
  minScanIntervalMinutes: null,
  attribution: null,
  markets: [],
  config: {},
  requiresApiKey: false,
  notes: null,
  lastScanAt: null,
  lastSuccessAt: null,
  lastError: null,
  lastJobCount: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('remoteOkAdapter', () => {
  const context = () => contextWith({ 'remoteok.com/api': json(jsonFixture('remoteok')) });

  it('claims only Remote OK sources', () => {
    expect(remoteOkAdapter.canHandle({ provider: 'remoteok' })).toBe(true);
    expect(remoteOkAdapter.canHandle({ provider: 'ashby' })).toBe(false);
  });

  /**
   * Remote OK's first array element is a terms-of-service object, not a job.
   * Treating it as a posting would create a nonsense record on every scan.
   */
  it('skips the legal preamble element', async () => {
    const jobs = await remoteOkAdapter.fetchJobs(source(), context());
    expect(jobs).toHaveLength(4);
    expect(jobs.map((j) => j.title)).not.toContain(undefined);
  });

  it('files each posting under its employer, not under Remote OK', async () => {
    const jobs = await remoteOkAdapter.fetchJobs(source(), context());
    expect(jobs.map((j) => j.employerName)).toContain('Tessera Labs');
    expect(jobs.map((j) => j.employerName)).toContain('Blackbird Interactive');
    expect(jobs.map((j) => j.employerName)).not.toContain('Remote OK');
    // The board itself is recorded as the source, separately from the employer.
    expect(new Set(jobs.map((j) => j.sourceIdentifier))).toEqual(new Set(['api']));
  });

  it('carries aggregate-board priority so an employer posting can take over', async () => {
    const jobs = await remoteOkAdapter.fetchJobs(source(), context());
    for (const job of jobs) expect(job.priority).toBe(SOURCE_PRIORITY.AGGREGATE_BOARD);
  });

  it('marks every posting remote, which is what the board is', async () => {
    const jobs = await remoteOkAdapter.fetchJobs(source(), context());
    for (const job of jobs) expect(job.remoteType).toBe('remote');
  });

  /**
   * Remote OK serves UTF-8 bytes that have been through a Latin-1 round trip,
   * so an em dash arrives as "â€”". Left alone it corrupts both the displayed
   * title and the dedupe key.
   */
  it('repairs mis-encoded characters in titles', async () => {
    const jobs = await remoteOkAdapter.fetchJobs(source(), context());
    const oracle = jobs.find((j) => j.title.includes('Oracle Fusion'))!;
    expect(oracle.title).toContain('—');
    expect(oracle.title).not.toContain('â');
  });

  it('leaves correctly encoded text untouched', () => {
    expect(repairMojibake('Senior Backend Engineer')).toBe('Senior Backend Engineer');
    expect(repairMojibake('Café Ops')).toBe('Café Ops');
  });

  /**
   * The fixture carries salary_min 30 / salary_max 36 on an annual field, and
   * 0/0 elsewhere. Both are implausible as annual pay, and a $30 "salary" would
   * drag the salary dimension to zero on a job that never stated one.
   */
  it('discards implausible salary figures rather than scoring them', async () => {
    const jobs = await remoteOkAdapter.fetchJobs(source(), context());
    for (const job of jobs) {
      if (job.salary) expect(job.salary.annualMin ?? 0).toBeGreaterThan(10_000);
    }
  });

  it('drops a trailing empty region from the location', async () => {
    const jobs = await remoteOkAdapter.fetchJobs(source(), context());
    const hk = jobs.find((j) => j.employerName === 'TS Imagine')!;
    expect(hk.locationRaw).toBe('Hong Kong');
  });

  it('reports a parse error when the payload is not an array', async () => {
    await expect(
      remoteOkAdapter.fetchJobs(source(), contextWith({ 'remoteok.com/api': json({ jobs: [] }) })),
    ).rejects.toThrow(/not an array/i);
  });

  it('surfaces an HTTP failure rather than returning nothing', async () => {
    await expect(
      remoteOkAdapter.fetchJobs(source(), contextWith({ 'remoteok.com/api': httpStatus(503) })),
    ).rejects.toThrow();
  });
});

describe('weWorkRemotelyAdapter', () => {
  const wwrSource = source({ provider: 'weworkremotely', name: 'WWR', identifier: 'programming' });
  const context = () => contextWith({ weworkremotely: text(textFixture('wwr.xml')) });

  it('builds a feed URL for each known category', () => {
    for (const feed of WWR_FEEDS) {
      expect(weWorkRemotelyAdapter.endpointFor(feed.id)).toMatch(
        /^https:\/\/weworkremotely\.com\//,
      );
    }
  });

  it('treats an unknown identifier as a literal path, so a new feed needs no code', () => {
    expect(weWorkRemotelyAdapter.endpointFor('/categories/remote-design-jobs.rss')).toBe(
      'https://weworkremotely.com/categories/remote-design-jobs.rss',
    );
  });

  /**
   * WWR encodes the employer as a "Employer: Title" prefix. Getting this wrong
   * files every posting under a made-up employer and breaks dedupe against the
   * same job on the employer's own board.
   */
  it('splits the employer out of the title prefix', async () => {
    const jobs = await weWorkRemotelyAdapter.fetchJobs(wwrSource, context());
    const toptal = jobs.find((j) => j.employerName === 'Toptal');
    expect(toptal).toBeDefined();
    expect(toptal!.title).not.toContain('Toptal:');
  });

  it('keeps the WWR listing URL, which their terms ask for', async () => {
    const jobs = await weWorkRemotelyAdapter.fetchJobs(wwrSource, context());
    for (const job of jobs) {
      expect(job.sourceUrl).toMatch(/^https:\/\/weworkremotely\.com\//);
      expect(job.applyUrl).toMatch(/^https:\/\/weworkremotely\.com\//);
    }
  });

  /**
   * The slug is stable across WWR's all-jobs and category feeds while the guid
   * is not, so the same posting seen twice must collapse to one occurrence.
   */
  it('derives a slug-based id so the same job in two feeds is one occurrence', async () => {
    const calls: Call[] = [];
    const fromProgramming = await weWorkRemotelyAdapter.fetchJobs(
      wwrSource,
      contextWith({ weworkremotely: text(textFixture('wwr.xml')) }, calls),
    );
    const fromAll = await weWorkRemotelyAdapter.fetchJobs(
      source({ provider: 'weworkremotely', name: 'WWR', identifier: 'all' }),
      contextWith({ weworkremotely: text(textFixture('wwr.xml')) }, calls),
    );

    expect(fromProgramming[0]!.externalId).toBe(fromAll[0]!.externalId);
    expect(fromProgramming[0]!.externalId).toMatch(/^wwr-/);
  });

  it('carries curated-board priority, above a plain aggregator', async () => {
    const jobs = await weWorkRemotelyAdapter.fetchJobs(wwrSource, context());
    expect(jobs[0]!.priority).toBe(SOURCE_PRIORITY.CURATED_BOARD);
    expect(SOURCE_PRIORITY.CURATED_BOARD).toBeLessThan(SOURCE_PRIORITY.EMPLOYER_ATS);
  });

  it('skips a posting whose employer cannot be determined', async () => {
    const feed = `<rss version="2.0"><channel><title>WWR</title>
      <item>
        <title>No Employer Prefix Here</title>
        <link>https://weworkremotely.com/remote-jobs/anonymous-role</link>
        <region>Anywhere</region>
      </item>
    </channel></rss>`;

    const jobs = await weWorkRemotelyAdapter.fetchJobs(
      wwrSource,
      contextWith({ weworkremotely: text(feed) }),
    );
    expect(jobs).toEqual([]);
  });
});

describe('remotiveAdapter', () => {
  const remotiveSource = source({
    provider: 'remotive',
    name: 'Remotive',
    identifier: 'software-dev',
  });
  const context = (calls: Call[] = []) =>
    contextWith({ 'remotive.com/api': json(jsonFixture('remotive')) }, calls);

  /**
   * Remotive's terms cap use at four requests a day. The floor is enforced in
   * the source config rather than left to the scan schedule, so an eager manual
   * scan cannot breach it either.
   */
  it('declares an interval floor that satisfies the publisher’s four-a-day cap', () => {
    expect(REMOTIVE_MIN_INTERVAL_MINUTES).toBeGreaterThanOrEqual((24 * 60) / 4);
  });

  it('requests the category the identifier names', async () => {
    const calls: Call[] = [];
    await remotiveAdapter.fetchJobs(remotiveSource, context(calls));
    expect(calls[0]!.url).toContain('category=software-dev');
  });

  it('omits the category filter for the "all" identifier', async () => {
    const calls: Call[] = [];
    await remotiveAdapter.fetchJobs(
      source({ provider: 'remotive', name: 'Remotive', identifier: 'all' }),
      context(calls),
    );
    expect(calls[0]!.url).not.toContain('category=all');
  });

  it('files postings under the employer named in the feed', async () => {
    const jobs = await remotiveAdapter.fetchJobs(remotiveSource, context());
    expect(jobs.map((j) => j.employerName)).toContain('Lemon.io');
    expect(jobs.map((j) => j.employerName)).toContain('TELUS Digital');
  });

  it('reads the candidate location requirement as the location', async () => {
    const jobs = await remotiveAdapter.fetchJobs(remotiveSource, context());
    const telus = jobs.find((j) => j.employerName === 'TELUS Digital')!;
    expect(telus.locationRaw).toContain('USA');
  });

  it('maps Remotive job types to employment types', async () => {
    const jobs = await remotiveAdapter.fetchJobs(remotiveSource, context());
    const telus = jobs.find((j) => j.employerName === 'TELUS Digital')!;
    expect(telus.employmentType).toBe('part_time');
  });

  it('treats an empty salary string as no salary rather than zero', async () => {
    const jobs = await remotiveAdapter.fetchJobs(remotiveSource, context());
    const lemon = jobs.find((j) => j.title === 'Senior QA Engineer')!;
    expect(lemon.salary).toBeNull();
  });
});

describe('jobicyAdapter', () => {
  const jobicySource = source({ provider: 'jobicy', name: 'Jobicy', identifier: 'geo=usa' });
  const context = (calls: Call[] = []) =>
    contextWith({ 'jobicy.com/api': json(jsonFixture('jobicy')) }, calls);

  it('passes the identifier through as the query', async () => {
    const calls: Call[] = [];
    await jobicyAdapter.fetchJobs(jobicySource, context(calls));
    expect(calls[0]!.url).toContain('geo=usa');
  });

  it('files postings under the employer', async () => {
    const jobs = await jobicyAdapter.fetchJobs(jobicySource, context());
    expect(jobs.map((j) => j.employerName)).toContain('NBCUniversal');
    expect(jobs.map((j) => j.employerName)).toContain('BetterHelp');
  });

  /**
   * Jobicy's terms require that application links point at the URL they supply,
   * so the adapter must not substitute a guessed employer URL.
   */
  it('keeps Jobicy’s own URL as the application link, as their terms require', async () => {
    const jobs = await jobicyAdapter.fetchJobs(jobicySource, context());
    for (const job of jobs) expect(job.applyUrl).toMatch(/^https:\/\/jobicy\.com\/jobs\//);
  });

  it('prefers the full description over the excerpt', async () => {
    const jobs = await jobicyAdapter.fetchJobs(jobicySource, context());
    const nbc = jobs.find((j) => j.employerName === 'NBCUniversal')!;
    expect(nbc.descriptionText.length).toBeGreaterThan(100);
  });

  it('reads the geo field as the location', async () => {
    const jobs = await jobicyAdapter.fetchJobs(jobicySource, context());
    // Jobicy's geo values are normalised to JobOS's own location vocabulary.
    expect(jobs[0]!.locationRaw).toMatch(/US/);
  });
});

describe('usaJobsAdapter', () => {
  const usaSource = source({
    provider: 'usajobs',
    name: 'USAJOBS',
    identifier: 'software engineer',
    requiresApiKey: true,
    priority: SOURCE_PRIORITY.OFFICIAL_GOVERNMENT,
  });

  const payload = {
    SearchResult: {
      SearchResultCount: 1,
      SearchResultItems: [
        {
          MatchedObjectId: '830000100',
          MatchedObjectDescriptor: {
            PositionID: 'ST-12345',
            PositionTitle: 'IT Specialist (INFOSEC)',
            PositionURI: 'https://www.usajobs.gov/job/830000100',
            ApplyURI: ['https://www.usajobs.gov/job/830000100/apply'],
            OrganizationName: 'Defense Information Systems Agency',
            DepartmentName: 'Department of Defense',
            PositionLocationDisplay: 'Columbus, Ohio',
            PositionStartDate: '2026-08-20',
            PositionEndDate: '2026-09-20',
            PublicationStartDate: '2026-08-20',
            PositionSchedule: [{ Name: 'Full-Time' }],
            PositionRemuneration: [
              {
                MinimumRange: '99000',
                MaximumRange: '128000',
                RateIntervalCode: 'PA',
                Description: 'Per Year',
              },
            ],
            UserArea: {
              Details: {
                JobSummary: 'Serve as an information security specialist.',
                MajorDuties: ['Assess systems.'],
                TeleworkEligible: 'Yes',
              },
            },
          },
        },
      ],
    },
  };

  it('targets the IT, computer science, and cybersecurity series', () => {
    expect(USAJOBS_SERIES).toContain('2210');
    expect(USAJOBS_SERIES.length).toBeGreaterThan(0);
  });

  /**
   * USAJOBS requires three headers. Without them the API answers 401, so this
   * asserts the credential actually reaches the request rather than being
   * silently dropped.
   */
  it('sends the required authentication headers', async () => {
    const calls: Call[] = [];
    await usaJobsAdapter.fetchJobs(usaSource, {
      ...contextWith({ 'usajobs.gov': json(payload) }, calls),
      credentials: { usajobs: { apiKey: 'test-key', email: 'user@example.com' } },
    } as FetchContext);

    const headers = calls[0]!.headers;
    expect(headers['authorization-key']).toBe('test-key');
    expect(headers['user-agent']).toBe('user@example.com');
    expect(headers.host).toBeDefined();
  });

  it('refuses to call the API without a key rather than sending an anonymous request', async () => {
    await expect(
      usaJobsAdapter.fetchJobs(usaSource, contextWith({ 'usajobs.gov': json(payload) })),
    ).rejects.toThrow(/api key/i);
  });

  it('reads a posting, its employer, and its salary', async () => {
    const jobs = await usaJobsAdapter.fetchJobs(usaSource, {
      ...contextWith({ 'usajobs.gov': json(payload) }),
      credentials: { usajobs: { apiKey: 'k', email: 'e@example.com' } },
    } as FetchContext);

    expect(jobs).toHaveLength(1);
    const job = jobs[0]!;
    expect(job.employerName).toBe('Defense Information Systems Agency');
    expect(job.title).toBe('IT Specialist (INFOSEC)');
    expect(job.salary!.annualMin).toBe(99_000);
    expect(job.salary!.annualMax).toBe(128_000);
    expect(job.applyUrl).toContain('usajobs.gov');
  });

  it('carries official-government priority, above any aggregator', async () => {
    const jobs = await usaJobsAdapter.fetchJobs(usaSource, {
      ...contextWith({ 'usajobs.gov': json(payload) }),
      credentials: { usajobs: { apiKey: 'k', email: 'e@example.com' } },
    } as FetchContext);

    expect(jobs[0]!.priority).toBe(SOURCE_PRIORITY.OFFICIAL_GOVERNMENT);
    expect(SOURCE_PRIORITY.OFFICIAL_GOVERNMENT).toBeGreaterThan(SOURCE_PRIORITY.AGGREGATE_BOARD);
  });
});

describe('jsonLdPageAdapter', () => {
  const pageSource = source({
    provider: 'generic_jsonld',
    name: 'Acme Careers',
    sourceKind: 'jsonld_page',
    identifier: 'https://acme.com/careers',
    priority: SOURCE_PRIORITY.EMPLOYER_JSONLD,
  });

  const posting = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Platform Engineer',
    description: '<p>Run the platform.</p>',
    datePosted: '2026-08-20',
    identifier: 'ACME-7',
    url: 'https://acme.com/careers/acme-7',
    directApply: true,
    hiringOrganization: { '@type': 'Organization', name: 'Acme Corp', sameAs: 'https://acme.com' },
    jobLocation: {
      '@type': 'Place',
      address: { addressLocality: 'Columbus', addressRegion: 'OH', addressCountry: 'US' },
    },
  };

  const html = (data: unknown): string =>
    `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`;

  it('uses the identifier directly as the page URL', () => {
    expect(jsonLdPageAdapter.endpointFor('https://acme.com/careers')).toBe(
      'https://acme.com/careers',
    );
  });

  it('reads a posting from the employer’s own markup', async () => {
    const jobs = await jsonLdPageAdapter.fetchJobs(
      pageSource,
      contextWith({ 'acme.com': text(html(posting), 'text/html') }),
    );

    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.employerName).toBe('Acme Corp');
    expect(jobs[0]!.employerDomain).toBe('acme.com');
    expect(jobs[0]!.priority).toBe(SOURCE_PRIORITY.EMPLOYER_JSONLD);
  });

  /**
   * A configured JSON-LD source pointing at a page with no markup is a
   * misconfiguration the user needs to see, so it surfaces as a source error
   * rather than a silent zero.
   */
  it('reports a page carrying no markup as a source error', async () => {
    await expect(
      jsonLdPageAdapter.fetchJobs(
        pageSource,
        contextWith({ 'acme.com': text('<html><body>Careers</body></html>', 'text/html') }),
      ),
    ).rejects.toThrow(/JobPosting/i);
  });

  it('surfaces a transport failure rather than reporting an empty board', async () => {
    await expect(
      jsonLdPageAdapter.fetchJobs(
        pageSource,
        contextWith({ 'acme.com': networkError('socket hang up') }),
      ),
    ).rejects.toThrow();
  });
});

describe('discoveryAdapter', () => {
  /**
   * Discovery sources exist because their robots.txt or terms rule out an
   * automatic feed. The adapter must therefore never fetch: it opens a search
   * for the user and nothing else.
   */
  it('fetches nothing at all', async () => {
    const calls: Call[] = [];
    const jobs = await discoveryAdapter.fetchJobs(
      source({ provider: 'nodesk', sourceKind: 'discovery', identifier: 'nodesk' }),
      contextWith({}, calls),
    );

    expect(jobs).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('claims discovery sources only', () => {
    for (const entry of DISCOVERY_SOURCES) {
      expect(
        discoveryAdapter.canHandle({ provider: entry.id } as Pick<SourceConfig, 'provider'>),
      ).toBe(true);
    }
    expect(discoveryAdapter.canHandle({ provider: 'remoteok' })).toBe(false);
  });

  it('gives every discovery source an https search URL and a stated rationale', () => {
    expect(DISCOVERY_SOURCES.length).toBeGreaterThan(0);
    for (const entry of DISCOVERY_SOURCES) {
      expect(entry.searchUrlTemplate).toMatch(/^https:\/\//);
      expect(entry.rationale.length).toBeGreaterThan(20);
      expect(entry.defaultQuery.length).toBeGreaterThan(0);
    }
  });

  it('includes the boards whose terms or robots.txt ruled out a feed', () => {
    const ids = DISCOVERY_SOURCES.map((entry) => entry.id);
    for (const expected of ['nodesk', 'hiringcafe', 'remote100k']) {
      expect(ids).toContain(expected);
    }
  });
});
