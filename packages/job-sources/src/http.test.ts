import { describe, expect, it } from 'vitest';
import { AppError } from '@jobos/shared';
import { HttpClient, hostOf, type Clock } from './http.js';

/**
 * A clock whose sleeps resolve instantly but still advance time. Injecting it
 * lets the retry and throttle behaviour be asserted exactly, with no real
 * waiting and no global timer mocking.
 */
function fakeClock(): Clock & { delays: number[]; elapsed: () => number } {
  let current = 1_700_000_000_000;
  const delays: number[] = [];
  return {
    now: () => current,
    sleep: async (ms: number) => {
      delays.push(ms);
      current += ms;
    },
    delays,
    elapsed: () => current - 1_700_000_000_000,
  };
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

describe('HttpClient', () => {
  it('returns parsed JSON', async () => {
    const client = new HttpClient({
      fetchImpl: (async () => jsonResponse({ ok: true })) as unknown as typeof fetch,
    });
    expect(await client.fetchJson('https://example.com/a')).toEqual({ ok: true });
  });

  it('sends a descriptive user agent', async () => {
    const seen: Record<string, string>[] = [];
    const client = new HttpClient({
      fetchImpl: (async (_url: string, init: RequestInit) => {
        seen.push(init.headers as Record<string, string>);
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });
    await client.fetchJson('https://example.com/a');
    expect(seen[0]!['user-agent']).toContain('JobOS');
  });

  it('retries a 500 and succeeds, backing off further each time', async () => {
    const clock = fakeClock();
    let attempts = 0;
    const client = new HttpClient({
      maxRetries: 2,
      clock,
      fetchImpl: (async () => {
        attempts++;
        return attempts < 3
          ? new Response('boom', { status: 500 })
          : jsonResponse({ recovered: true });
      }) as unknown as typeof fetch,
    });
    expect(await client.fetchJson('https://example.com/a')).toEqual({ recovered: true });
    expect(attempts).toBe(3);
    expect(clock.delays).toHaveLength(2);
    expect(clock.delays[1]!).toBeGreaterThan(clock.delays[0]!);
  });

  it('gives up after the retry budget and reports the status', async () => {
    const client = new HttpClient({
      maxRetries: 1,
      clock: fakeClock(),
      fetchImpl: (async () => new Response('boom', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(client.fetchJson('https://example.com/a')).rejects.toThrow(/503/);
  });

  it('surfaces rate limiting with its own error code', async () => {
    const client = new HttpClient({
      maxRetries: 0,
      fetchImpl: (async () =>
        new Response('slow down', {
          status: 429,
          headers: { 'retry-after': '1' },
        })) as unknown as typeof fetch,
    });
    await expect(client.fetchJson('https://example.com/a')).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('honours Retry-After over its own backoff schedule', async () => {
    const clock = fakeClock();
    let attempts = 0;
    const client = new HttpClient({
      maxRetries: 1,
      clock,
      fetchImpl: (async () => {
        attempts++;
        return attempts === 1
          ? new Response('slow', { status: 429, headers: { 'retry-after': '2' } })
          : jsonResponse({ ok: true });
      }) as unknown as typeof fetch,
    });

    await client.fetchJson('https://example.com/a');
    expect(clock.delays).toContain(2000);
  });

  it('does not retry a 404 — a missing board is not a transient failure', async () => {
    let attempts = 0;
    const client = new HttpClient({
      maxRetries: 3,
      fetchImpl: (async () => {
        attempts++;
        return new Response('nope', { status: 404 });
      }) as unknown as typeof fetch,
    });
    await expect(client.fetchJson('https://example.com/a')).rejects.toThrow(/404/);
    expect(attempts).toBe(1);
  });

  it('reports invalid JSON as a parse failure, not a fetch failure', async () => {
    const client = new HttpClient({
      fetchImpl: (async () =>
        new Response('<html>not json</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })) as unknown as typeof fetch,
    });
    await expect(client.fetchJson('https://example.com/a')).rejects.toMatchObject({
      code: 'SOURCE_PARSE',
    });
  });

  it('serves a 304 from its cache instead of failing', async () => {
    let call = 0;
    const client = new HttpClient({
      fetchImpl: (async () => {
        call++;
        return call === 1
          ? jsonResponse(
              { jobs: [1, 2] },
              { headers: { etag: 'W/"abc"', 'content-type': 'application/json' } },
            )
          : new Response(null, { status: 304 });
      }) as unknown as typeof fetch,
    });

    const first = await client.fetchJson('https://example.com/board');
    const second = await client.fetchJson('https://example.com/board');
    expect(second).toEqual(first);
    expect(call).toBe(2);
  });

  it('sends a conditional header once it has an ETag', async () => {
    const headers: Record<string, string>[] = [];
    const client = new HttpClient({
      fetchImpl: (async (_url: string, init: RequestInit) => {
        headers.push(init.headers as Record<string, string>);
        return jsonResponse({}, { headers: { etag: '"v1"', 'content-type': 'application/json' } });
      }) as unknown as typeof fetch,
    });
    await client.fetchJson('https://example.com/board');
    await client.fetchJson('https://example.com/board');
    expect(headers[0]!['if-none-match']).toBeUndefined();
    expect(headers[1]!['if-none-match']).toBe('"v1"');
  });

  it('propagates cancellation as a distinct error', async () => {
    const controller = new AbortController();
    controller.abort();
    const client = new HttpClient({
      maxRetries: 0,
      fetchImpl: (async (_url: string, init: RequestInit) => {
        if (init.signal?.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }
        return jsonResponse({});
      }) as unknown as typeof fetch,
    });
    await expect(
      client.fetchJson('https://example.com/a', { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('budgets per host, so a different host is never made to wait', async () => {
    const clock = fakeClock();
    const client = new HttpClient({
      requestsPerMinute: 2,
      clock,
      fetchImpl: (async () => jsonResponse({})) as unknown as typeof fetch,
    });

    await client.fetchJson('https://a.example.com/1');
    await client.fetchJson('https://a.example.com/2');
    // Host a's budget is now spent, but host b has its own.
    await client.fetchJson('https://b.example.com/1');
    expect(clock.delays).toHaveLength(0);

    // A third call to host a must wait for its 60s window to roll over.
    await client.fetchJson('https://a.example.com/3');
    expect(clock.delays).toHaveLength(1);
    expect(clock.delays[0]!).toBeGreaterThan(59_000);
  });

  it('skips the rate limiter when a caller asks for an immediate request', async () => {
    const clock = fakeClock();
    const client = new HttpClient({
      requestsPerMinute: 1,
      clock,
      fetchImpl: (async () => jsonResponse({})) as unknown as typeof fetch,
    });
    await client.fetchJson('https://a.example.com/1', { immediate: true });
    await client.fetchJson('https://a.example.com/2', { immediate: true });
    expect(clock.delays).toHaveLength(0);
  });

  it('wraps a network error as a source-fetch failure', async () => {
    const client = new HttpClient({
      maxRetries: 0,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
    });
    await expect(client.fetchJson('https://example.com/a')).rejects.toBeInstanceOf(AppError);
  });
});

describe('hostOf', () => {
  it('extracts the host', () => {
    expect(hostOf('https://api.lever.co/v0/postings/x')).toBe('api.lever.co');
  });

  it('degrades gracefully on a malformed URL', () => {
    expect(hostOf('not a url')).toBe('not a url');
  });
});
