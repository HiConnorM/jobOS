import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { SourceConfig } from '@jobos/shared';
import { DEFAULT_METRO_AREAS } from '@jobos/shared';
import { ashbyAdapter } from './ashby.js';
import { leverAdapter } from './lever.js';
import { greenhouseAdapter } from './greenhouse.js';
import { workableAdapter } from './workable.js';
import { customJsonAdapter } from './custom-json.js';
import { HttpClient } from '../http.js';
import type { FetchContext } from '../types.js';

/**
 * Adapter tests run entirely against sanitised fixtures captured from the real
 * public APIs. No unit test makes a network request, so the suite is fast,
 * offline, and cannot be broken by an employer changing a posting.
 */
const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../tests/fixtures/sources/${name}.json`, import.meta.url),
      'utf8',
    ),
  );

/** A fetch stub that returns a fixture and records the URLs requested. */
function stubFetch(responses: Record<string, unknown>, calls: string[] = []) {
  return async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push(url);
    const match = Object.keys(responses).find((key) => url.includes(key));
    if (!match) {
      return new Response('not found', { status: 404 });
    }
    return new Response(JSON.stringify(responses[match]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

function contextWith(responses: Record<string, unknown>, calls: string[] = []): FetchContext {
  return {
    http: new HttpClient({
      fetchImpl: stubFetch(responses, calls) as typeof fetch,
      requestsPerMinute: 10_000,
    }),
    metros: DEFAULT_METRO_AREAS,
    immediate: true,
  };
}

const source = (overrides: Partial<SourceConfig> = {}): SourceConfig => ({
  id: 1,
  name: 'Example Corp',
  provider: 'ashby',
  sourceKind: 'employer_ats',
  identifier: 'example',
  employerId: 1,
  enabled: true,
  priority: 100,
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

describe('ashbyAdapter', () => {
  const context = contextWith({ 'posting-api/job-board': fixture('ashby') });

  it('builds its endpoint from the board slug', () => {
    expect(ashbyAdapter.endpointFor('acme')).toContain('/job-board/acme');
    expect(ashbyAdapter.endpointFor('acme')).toContain('includeCompensation=true');
  });

  it('claims only Ashby sources', () => {
    expect(ashbyAdapter.canHandle({ provider: 'ashby' })).toBe(true);
    expect(ashbyAdapter.canHandle({ provider: 'lever' })).toBe(false);
  });

  it('skips unlisted postings, which are drafts rather than open roles', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    expect(jobs.map((j) => j.title)).not.toContain('Unlisted Draft Role');
    expect(jobs).toHaveLength(3);
  });

  it('trims whitespace that Ashby leaves in titles', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    expect(jobs.some((j) => j.title === 'Security Engineer, Cloud')).toBe(true);
    expect(jobs.every((j) => j.title === j.title.trim())).toBe(true);
  });

  it('reads structured compensation and annualises it', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    const withSalary = jobs.find((j) => j.salary?.source === 'structured');
    expect(withSalary).toBeDefined();
    expect(withSalary!.salary!.annualMin).toBeGreaterThan(50_000);
    expect(withSalary!.salary!.currency).toBe('USD');
  });

  it('merges secondary locations into the raw location string', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    const multi = jobs.find((j) => j.locations.length > 1);
    expect(multi).toBeDefined();
    expect(multi!.locationRaw).toContain(';');
  });

  it('trusts the provider workplace type over the location strings', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    const hybrid = jobs.find((j) => j.title === 'Security Engineer, Cloud');
    // The posting lists "Remote (US)" among its locations but declares Hybrid.
    expect(hybrid!.remoteType).toBe('hybrid');
  });

  it('produces plain text from the HTML description', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    expect(jobs[0]!.descriptionText.length).toBeGreaterThan(100);
    expect(jobs[0]!.descriptionText).not.toContain('<p>');
  });

  it('keeps the apply URL and the source URL distinct', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    expect(jobs[0]!.applyUrl).toContain('/application');
    expect(jobs[0]!.sourceUrl).not.toContain('/application');
  });

  it('retains the raw payload for debugging', async () => {
    const jobs = await ashbyAdapter.fetchJobs(source(), context);
    expect(jobs[0]!.raw).toBeTypeOf('object');
  });

  it('rejects a response that is not an object', async () => {
    const bad = contextWith({ 'posting-api/job-board': [1, 2, 3] });
    await expect(ashbyAdapter.fetchJobs(source(), bad)).rejects.toThrow(/not an object/i);
  });
});

describe('leverAdapter', () => {
  const context = contextWith({ 'api.lever.co': fixture('lever') });

  it('builds its endpoint', () => {
    expect(leverAdapter.endpointFor('acme')).toBe(
      'https://api.lever.co/v0/postings/acme?mode=json',
    );
  });

  it('normalises every posting', async () => {
    const jobs = await leverAdapter.fetchJobs(source({ provider: 'lever' }), context);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]!.provider).toBe('lever');
  });

  it('recovers the salary Lever buries in prose', async () => {
    const jobs = await leverAdapter.fetchJobs(source({ provider: 'lever' }), context);
    const withSalary = jobs.find((j) => j.salary !== null);
    expect(withSalary).toBeDefined();
    expect(withSalary!.salary!.source).toBe('parsed_text');
    expect(withSalary!.salary!.annualMin).toBeGreaterThan(50_000);
  });

  it('includes the requirement bullets from `lists` in the description', async () => {
    const jobs = await leverAdapter.fetchJobs(source({ provider: 'lever' }), context);
    // Skill extraction depends on these; dropping them would gut the score.
    expect(jobs[0]!.descriptionText.length).toBeGreaterThan(
      (fixture('lever') as { descriptionPlain: string }[])[0]!.descriptionPlain.length,
    );
  });

  it('converts Lever epoch-millisecond dates to ISO', async () => {
    const jobs = await leverAdapter.fetchJobs(source({ provider: 'lever' }), context);
    expect(jobs[0]!.postedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('reads the provider workplace type', async () => {
    const jobs = await leverAdapter.fetchJobs(source({ provider: 'lever' }), context);
    expect(jobs.find((j) => j.title.includes('Advertising'))!.remoteType).toBe('remote');
  });

  it('collects all locations', async () => {
    const jobs = await leverAdapter.fetchJobs(source({ provider: 'lever' }), context);
    const multi = jobs.find((j) => j.title.includes('Experience'));
    expect(multi!.locationRaw).toContain('Stockholm');
  });

  it('rejects a non-array response', async () => {
    const bad = contextWith({ 'api.lever.co': { jobs: [] } });
    await expect(leverAdapter.fetchJobs(source({ provider: 'lever' }), bad)).rejects.toThrow(
      /array/i,
    );
  });
});

describe('greenhouseAdapter', () => {
  const context = contextWith({ 'boards-api.greenhouse.io': fixture('greenhouse') });

  it('builds its endpoint with content included', () => {
    expect(greenhouseAdapter.endpointFor('acme')).toContain('/boards/acme/jobs?content=true');
  });

  it('decodes the double-encoded HTML Greenhouse serves', async () => {
    const jobs = await greenhouseAdapter.fetchJobs(source({ provider: 'greenhouse' }), context);
    // Raw content contains "&lt;h2&gt;"; a single decode pass would leave "<h2>"
    // as literal text rather than markup.
    expect(jobs[0]!.descriptionText).not.toContain('&lt;');
    expect(jobs[0]!.descriptionText).not.toContain('<h2>');
    expect(jobs[0]!.descriptionText).toContain('Who we are');
  });

  it('uses the company name from the payload', async () => {
    const jobs = await greenhouseAdapter.fetchJobs(source({ provider: 'greenhouse' }), context);
    expect(jobs[0]!.employerName).toBe('Stripe');
  });

  it('parses a multi-location string into several locations', async () => {
    const jobs = await greenhouseAdapter.fetchJobs(source({ provider: 'greenhouse' }), context);
    const multi = jobs.find((j) => j.title.includes('Grower'));
    expect(multi!.locations.length).toBeGreaterThan(1);
  });

  it('carries the department through', async () => {
    const jobs = await greenhouseAdapter.fetchJobs(source({ provider: 'greenhouse' }), context);
    expect(jobs[0]!.department).toBeTruthy();
  });

  it('uses one URL for both applying and viewing, as Greenhouse does', async () => {
    const jobs = await greenhouseAdapter.fetchJobs(source({ provider: 'greenhouse' }), context);
    expect(jobs[0]!.applyUrl).toContain('gh_jid=');
    expect(jobs[0]!.applyUrl).toBe(jobs[0]!.sourceUrl);
  });
});

describe('workableAdapter', () => {
  it('normalises a widget payload', async () => {
    const context = contextWith({
      'apply.workable.com': {
        name: 'Example Corp',
        jobs: [
          {
            shortcode: 'ABC123',
            title: 'Backend Engineer',
            description: '<p>Build APIs in Node.js.</p>',
            requirements: '<ul><li>3+ years of TypeScript</li></ul>',
            city: 'Columbus',
            state: 'OH',
            country: 'United States',
            employment_type: 'Full-time',
            telecommuting: false,
            department: 'Engineering',
            published_on: '2026-08-01',
            url: 'https://apply.workable.com/example/j/ABC123/',
          },
        ],
      },
    });
    const jobs = await workableAdapter.fetchJobs(source({ provider: 'workable' }), context);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.title).toBe('Backend Engineer');
    expect(jobs[0]!.locationRaw).toBe('Columbus, OH');
    expect(jobs[0]!.locations[0]!.metroId).toBe('columbus-oh');
    expect(jobs[0]!.employmentType).toBe('full_time');
    expect(jobs[0]!.descriptionText).toContain('TypeScript');
  });

  it('marks a telecommuting job as remote', async () => {
    const context = contextWith({
      'apply.workable.com': {
        name: 'Example Corp',
        jobs: [
          {
            shortcode: 'R1',
            title: 'Remote Engineer',
            description: '<p>Work anywhere.</p>',
            country: 'United States',
            telecommuting: true,
            url: 'https://apply.workable.com/example/j/R1/',
          },
        ],
      },
    });
    const jobs = await workableAdapter.fetchJobs(source({ provider: 'workable' }), context);
    expect(jobs[0]!.remoteType).toBe('remote');
  });
});

describe('customJsonAdapter', () => {
  it('reads a plain array feed', async () => {
    const context = contextWith({
      'example.com': [
        {
          id: '1',
          title: 'Platform Engineer',
          location: 'Columbus, OH',
          description: '<p>Own our deployment platform. Kubernetes and Terraform.</p>',
          applyUrl: 'https://example.com/apply/1',
          postedAt: '2026-08-10',
        },
      ],
    });
    const jobs = await customJsonAdapter.fetchJobs(
      source({ provider: 'custom_json', identifier: 'https://example.com/jobs.json' }),
      context,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.title).toBe('Platform Engineer');
    expect(jobs[0]!.locations[0]!.metroId).toBe('columbus-oh');
  });

  it('finds a nested job array', async () => {
    const context = contextWith({
      'example.com': {
        data: { openings: [{ name: 'SRE', url: 'https://example.com/1', city: 'Austin, TX' }] },
      },
    });
    const jobs = await customJsonAdapter.fetchJobs(
      source({ provider: 'custom_json', identifier: 'https://example.com/jobs.json' }),
      context,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.title).toBe('SRE');
  });

  it('skips entries missing a title or URL rather than failing the feed', async () => {
    const context = contextWith({
      'example.com': {
        jobs: [{ title: 'No URL' }, { title: 'Good', url: 'https://example.com/2' }],
      },
    });
    const jobs = await customJsonAdapter.fetchJobs(
      source({ provider: 'custom_json', identifier: 'https://example.com/jobs.json' }),
      context,
    );
    expect(jobs).toHaveLength(1);
  });

  it('rejects an identifier that is not a URL', async () => {
    const context = contextWith({});
    await expect(
      customJsonAdapter.fetchJobs(
        source({ provider: 'custom_json', identifier: 'not-a-url' }),
        context,
      ),
    ).rejects.toThrow(/full http/i);
  });

  it('reports a feed it cannot understand', async () => {
    const context = contextWith({ 'example.com': { something: 'else' } });
    await expect(
      customJsonAdapter.fetchJobs(
        source({ provider: 'custom_json', identifier: 'https://example.com/jobs.json' }),
        context,
      ),
    ).rejects.toThrow(/no recognisable job array/i);
  });
});
