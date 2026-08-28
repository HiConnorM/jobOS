import { describe, expect, it } from 'vitest';
import { DEFAULT_METRO_AREAS } from '@jobos/shared';
import {
  extractCanonicalLink,
  identifyAts,
  isEnterpriseAts,
  resolveCanonicalUrl,
} from './canonical-url.js';
import { HttpClient } from '../http.js';

/**
 * Canonical URL resolution.
 *
 * The governing rule under test is that a URL is never invented. Every result
 * must trace to something the page actually published — a recognised ATS host,
 * its own `<link rel="canonical">`, or its JobPosting markup. When no signal is
 * strong enough the aggregator URL is kept, because sending someone to a
 * guessed application form is worse than sending them to the listing they had.
 */

function httpWith(pages: Record<string, string | { status: number }>): HttpClient {
  const fetchImpl = async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const key = Object.keys(pages).find((candidate) => url.includes(candidate));
    if (!key) return new Response('not found', { status: 404 });

    const page = pages[key]!;
    if (typeof page === 'object') return new Response('error', { status: page.status });
    return new Response(page, { status: 200, headers: { 'content-type': 'text/html' } });
  };

  // A fake clock so the 500-status test does not sit through real backoff.
  let now = 1_700_000_000_000;
  return new HttpClient({
    fetchImpl: fetchImpl as typeof fetch,
    requestsPerMinute: 10_000,
    clock: {
      now: () => now,
      sleep: async (ms: number) => {
        now += ms;
      },
    },
  });
}

const jobPostingPage = (posting: Record<string, unknown>): string =>
  `<html><head><script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Senior Backend Engineer',
    description: '<p>Build things.</p>',
    ...posting,
  })}</script></head><body></body></html>`;

describe('identifyAts', () => {
  it('recognises each supported ATS and extracts the board slug', () => {
    expect(identifyAts('https://jobs.ashbyhq.com/acme/1234')).toEqual({
      provider: 'ashby',
      identifier: 'acme',
    });
    expect(identifyAts('https://jobs.lever.co/acme/abc-def')).toEqual({
      provider: 'lever',
      identifier: 'acme',
    });
    expect(identifyAts('https://boards.greenhouse.io/acme/jobs/4001')).toEqual({
      provider: 'greenhouse',
      identifier: 'acme',
    });
    expect(identifyAts('https://jobs.smartrecruiters.com/Acme/7001')).toEqual({
      provider: 'smartrecruiters',
      identifier: 'Acme',
    });
    expect(identifyAts('https://apply.workable.com/acme/j/ABC123/')).toEqual({
      provider: 'workable',
      identifier: 'acme',
    });
  });

  it('reads a Recruitee slug from the subdomain rather than the path', () => {
    expect(identifyAts('https://acme.recruitee.com/o/backend-engineer')).toEqual({
      provider: 'recruitee',
      identifier: 'acme',
    });
  });

  it('reads the board token out of an embedded Greenhouse URL', () => {
    expect(identifyAts('https://boards.greenhouse.io/embed/job_app?for=acme&token=1')).toEqual({
      provider: 'greenhouse',
      identifier: 'acme',
    });
  });

  it('returns null for a plain company site or a malformed URL', () => {
    expect(identifyAts('https://acme.com/careers/backend')).toBeNull();
    expect(identifyAts('not a url')).toBeNull();
    expect(identifyAts('')).toBeNull();
  });

  it('is not fooled by an ATS name appearing in a non-ATS host', () => {
    expect(identifyAts('https://greenhouse.io.evil.example/acme')).toBeNull();
    expect(identifyAts('https://notlever.co/acme')).toBeNull();
  });
});

describe('isEnterpriseAts', () => {
  it('recognises the big enterprise platforms', () => {
    expect(isEnterpriseAts('https://acme.wd1.myworkdayjobs.com/en-US/careers/job/123')).toBe(true);
    expect(isEnterpriseAts('https://careers-acme.icims.com/jobs/4001/login')).toBe(true);
    expect(isEnterpriseAts('https://acme.taleo.net/careersection/jobdetail.ftl')).toBe(true);
  });

  it('does not claim ordinary company sites', () => {
    expect(isEnterpriseAts('https://acme.com/careers')).toBe(false);
  });
});

describe('resolveCanonicalUrl', () => {
  const http = httpWith({});

  it('recognises an ATS URL offline, with no request at all', async () => {
    const result = await resolveCanonicalUrl('https://jobs.ashbyhq.com/acme/1234', {
      http,
      offline: true,
    });

    expect(result.confidence).toBe('high');
    expect(result.via).toBe('ats_pattern');
    expect(result.atsProvider).toBe('ashby');
    expect(result.atsIdentifier).toBe('acme');
    expect(result.url).toBe('https://jobs.ashbyhq.com/acme/1234');
  });

  it('recognises an enterprise ATS URL as already canonical', async () => {
    const result = await resolveCanonicalUrl(
      'https://acme.wd1.myworkdayjobs.com/en-US/careers/job/123',
      { http, offline: true },
    );
    expect(result.confidence).toBe('high');
  });

  /**
   * The core promotion case: an aggregator page whose JobPosting markup names
   * the employer's own Greenhouse application URL.
   */
  it('resolves an aggregator page to the employer’s ATS posting', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({
        'aggregator.example': jobPostingPage({
          url: 'https://boards.greenhouse.io/acme/jobs/4001',
          directApply: true,
          hiringOrganization: {
            '@type': 'Organization',
            name: 'Acme Corp',
            sameAs: 'https://acme.com',
          },
        }),
      }),
    });

    expect(result.resolved).toBe(true);
    expect(result.confidence).toBe('high');
    expect(result.via).toBe('jsonld');
    expect(result.url).toBe('https://boards.greenhouse.io/acme/jobs/4001');
    expect(result.atsProvider).toBe('greenhouse');
    expect(result.employerName).toBe('Acme Corp');
    expect(result.employerDomain).toBe('acme.com');
  });

  it('rates a bare employer URL as medium rather than high confidence', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({
        'aggregator.example': jobPostingPage({
          url: 'https://acme.com/careers/backend-engineer',
          directApply: true,
          hiringOrganization: { '@type': 'Organization', name: 'Acme Corp' },
        }),
      }),
    });

    expect(result.resolved).toBe(true);
    expect(result.confidence).toBe('medium');
    expect(result.atsProvider).toBeNull();
  });

  /**
   * `directApply: false` means the markup's URL is not where applications are
   * taken, so following it would send the user somewhere they cannot apply.
   */
  it('does not follow a posting URL that disclaims direct application', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({
        'aggregator.example': jobPostingPage({
          url: 'https://aggregator.example/apply/9',
          directApply: false,
          hiringOrganization: {
            '@type': 'Organization',
            name: 'Acme Corp',
            sameAs: 'https://acme.com',
          },
        }),
      }),
    });

    expect(result.url).not.toBe('https://aggregator.example/apply/9');
    expect(result.employerName).toBe('Acme Corp');
  });

  it('falls back to a declared canonical link when there is no markup', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({
        'aggregator.example':
          '<html><head><link rel="canonical" href="https://boards.greenhouse.io/acme/jobs/4001"></head></html>',
      }),
    });

    expect(result.via).toBe('canonical_link');
    expect(result.url).toBe('https://boards.greenhouse.io/acme/jobs/4001');
    expect(result.confidence).toBe('high');
  });

  it('rates a canonical link that is not an ATS as low confidence', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({
        'aggregator.example':
          '<html><head><link rel="canonical" href="https://aggregator.example/jobs/backend-9"></head></html>',
      }),
    });
    expect(result.confidence).toBe('low');
  });

  /**
   * The most important negative case. With no usable signal, the input URL must
   * come back untouched and clearly marked — never a constructed guess at where
   * the employer's board "probably" is.
   */
  it('keeps the original URL when nothing can be resolved', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({ 'aggregator.example': '<html><body>A job listing</body></html>' }),
    });

    expect(result.url).toBe('https://aggregator.example/job/9');
    expect(result.resolved).toBe(false);
    expect(result.confidence).toBe('none');
    expect(result.note).toMatch(/kept the original/i);
  });

  it('keeps the original URL when the page cannot be fetched', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({ 'aggregator.example': { status: 500 } }),
    });

    expect(result.url).toBe('https://aggregator.example/job/9');
    expect(result.resolved).toBe(false);
    expect(result.confidence).toBe('none');
  });

  it('never throws, so a failed resolution cannot break an import', async () => {
    await expect(
      resolveCanonicalUrl('https://unreachable.example/job/1', { http: httpWith({}) }),
    ).resolves.toBeDefined();
  });

  it('does not treat a self-referential markup URL as a resolution', async () => {
    const result = await resolveCanonicalUrl('https://aggregator.example/job/9', {
      http: httpWith({
        'aggregator.example': jobPostingPage({
          url: 'https://aggregator.example/job/9',
          hiringOrganization: { '@type': 'Organization', name: 'Acme Corp' },
        }),
      }),
    });

    expect(result.resolved).toBe(false);
    expect(result.url).toBe('https://aggregator.example/job/9');
    // The employer name is still worth keeping.
    expect(result.employerName).toBe('Acme Corp');
  });
});

describe('extractCanonicalLink', () => {
  const base = 'https://example.com/jobs/1';

  it('reads the link in either attribute order', () => {
    expect(extractCanonicalLink('<link rel="canonical" href="https://example.com/a">', base)).toBe(
      'https://example.com/a',
    );
    expect(extractCanonicalLink('<link href="https://example.com/b" rel="canonical">', base)).toBe(
      'https://example.com/b',
    );
  });

  it('resolves a relative href against the page URL', () => {
    expect(extractCanonicalLink('<link rel="canonical" href="/jobs/2">', base)).toBe(
      'https://example.com/jobs/2',
    );
  });

  /**
   * A canonical link is attacker-controlled input on an untrusted page, so a
   * javascript: or file: URL must never be handed back to be opened.
   */
  it('rejects a non-http scheme', () => {
    expect(
      extractCanonicalLink('<link rel="canonical" href="javascript:alert(1)">', base),
    ).toBeNull();
    expect(
      extractCanonicalLink('<link rel="canonical" href="file:///etc/passwd">', base),
    ).toBeNull();
  });

  it('returns null when there is no canonical link', () => {
    expect(extractCanonicalLink('<html><head><title>Job</title></head></html>', base)).toBeNull();
  });
});

describe('metro data is available to resolution consumers', () => {
  it('ships the documented metro areas', () => {
    expect(DEFAULT_METRO_AREAS.length).toBe(36);
  });
});
