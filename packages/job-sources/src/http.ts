import { AppError } from '@jobos/shared';

/**
 * Identify JobOS honestly to the employer endpoints it reads. These are public
 * job-board APIs; a real user agent is basic courtesy and makes it possible for
 * an operator to see who is calling.
 */
export const DEFAULT_USER_AGENT =
  'JobOS/0.1 (local job-search assistant; +https://github.com/HiConnorM)';

/**
 * Time seam. Injecting it lets tests exercise backoff and throttling without
 * actually waiting, and keeps the wait arithmetic honest — a fake clock that
 * never advances would otherwise spin forever.
 */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface HttpClientOptions {
  requestsPerMinute?: number;
  timeoutMs?: number;
  maxRetries?: number;
  userAgent?: string;
  /** Injected in tests so no unit test ever touches the network. */
  fetchImpl?: typeof fetch;
  clock?: Clock;
  onLog?: (
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    context?: Record<string, unknown>,
  ) => void;
}

export interface FetchJsonOptions {
  headers?: Record<string, string>;
  /** Skip the shared rate limiter — used by "Test source" so it feels instant. */
  immediate?: boolean;
  signal?: AbortSignal;
}

interface CacheEntry {
  etag?: string;
  lastModified?: string;
  body: unknown;
}

/**
 * A polite HTTP client for public job boards.
 *
 * Three behaviours matter here and are the reason this is not a bare `fetch`:
 * a shared token-bucket rate limiter so a scan across hundreds of companies
 * never hammers one host, exponential backoff that honours `Retry-After`, and
 * conditional requests so unchanged boards cost almost nothing on a rescan.
 */
export class HttpClient {
  private readonly requestsPerMinute: number;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;
  private readonly clock: Clock;
  private readonly onLog: HttpClientOptions['onLog'];

  /** Per-host timestamps of recent requests, for the token bucket. */
  private readonly recentRequests = new Map<string, number[]>();
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: HttpClientOptions = {}) {
    this.requestsPerMinute = options.requestsPerMinute ?? 30;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxRetries = options.maxRetries ?? 3;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.clock = options.clock ?? systemClock;
    this.onLog = options.onLog;
  }

  /**
   * Fetch a text document (RSS, Atom, HTML). Shares the throttling, retry, and
   * conditional-request behaviour of fetchJson.
   */
  async fetchText(url: string, options: FetchJsonOptions = {}): Promise<string> {
    const body = await this.request(url, options, 'text');
    return body as string;
  }

  async fetchJson<T>(url: string, options: FetchJsonOptions = {}): Promise<T> {
    return (await this.request(url, options, 'json')) as T;
  }

  private async request(
    url: string,
    options: FetchJsonOptions,
    mode: 'json' | 'text',
  ): Promise<unknown> {
    if (!options.immediate) await this.throttle(url);

    // Keyed by mode as well as URL: a 304 must not hand back a JSON body to a
    // caller that asked for text, or vice versa.
    const cacheKey = `${mode}:${url}`;
    const cached = this.cache.get(cacheKey);
    const headers: Record<string, string> = {
      accept:
        mode === 'json'
          ? 'application/json'
          : 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
      'user-agent': this.userAgent,
    };
    // Caller headers are merged case-insensitively so a per-source override
    // replaces the default rather than being sent alongside it. USAJOBS is the
    // reason: it authenticates by requiring User-Agent to be exactly the
    // registered email, and two user-agent entries are combined into one
    // comma-joined value that the API rejects.
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      const lower = name.toLowerCase();
      delete headers[lower];
      headers[lower] = value;
    }
    if (cached?.etag) headers['if-none-match'] = cached.etag;
    if (cached?.lastModified) headers['if-modified-since'] = cached.lastModified;

    let lastError: unknown = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (attempt > 0) {
        const delay = this.backoffDelay(attempt, lastError);
        this.onLog?.('debug', 'Retrying request', { url, attempt, delayMs: delay });
        await this.clock.sleep(delay);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const signal = options.signal
        ? anySignal([options.signal, controller.signal])
        : controller.signal;

      try {
        const response = await this.fetchImpl(url, { headers, signal, redirect: 'follow' });

        // 304 means the board has not changed since the last scan.
        if (response.status === 304 && cached) {
          this.onLog?.('debug', 'Source unchanged since last scan', { url });
          return cached.body;
        }

        if (response.status === 429 || response.status >= 500) {
          lastError = new RetryableHttpError(response.status, retryAfterMs(response));
          if (attempt === this.maxRetries) break;
          continue;
        }

        if (!response.ok) {
          throw new AppError('SOURCE_FETCH', `HTTP ${response.status} from ${hostOf(url)}`, {
            status: response.status,
            url,
          });
        }

        const text = await response.text();
        let body: unknown;
        if (mode === 'text') {
          // Feeds and career pages are XML or HTML; parsing them as JSON would
          // fail every RSS and JSON-LD source.
          body = text;
        } else {
          try {
            body = JSON.parse(text) as unknown;
          } catch {
            throw new AppError('SOURCE_PARSE', `Response from ${hostOf(url)} was not valid JSON`, {
              url,
            });
          }
        }

        const etag = response.headers.get('etag');
        const lastModified = response.headers.get('last-modified');
        if (etag || lastModified) {
          this.cache.set(cacheKey, {
            body,
            ...(etag ? { etag } : {}),
            ...(lastModified ? { lastModified } : {}),
          });
        }

        return body;
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (isAbortError(err)) {
          if (options.signal?.aborted) throw new AppError('CANCELLED', 'Scan cancelled');
          lastError = new AppError('SOURCE_FETCH', `Request to ${hostOf(url)} timed out`);
        } else {
          lastError = err;
        }
        if (attempt === this.maxRetries) break;
      } finally {
        clearTimeout(timer);
      }
    }

    if (lastError instanceof RetryableHttpError) {
      throw new AppError(
        lastError.status === 429 ? 'RATE_LIMITED' : 'SOURCE_FETCH',
        `HTTP ${lastError.status} from ${hostOf(url)} after ${this.maxRetries + 1} attempts`,
        { url, status: lastError.status },
      );
    }
    throw AppError.from(lastError, 'SOURCE_FETCH');
  }

  /**
   * Hold a request until this host's budget allows it.
   *
   * Budget is per host, not global: scanning 200 companies spread across four
   * ATS providers should not be four times slower than it needs to be, but no
   * single provider should ever see a burst.
   */
  private async throttle(url: string): Promise<void> {
    const host = hostOf(url);
    const windowMs = 60_000;

    // Bounded loop rather than recursion: a clock that does not advance (a test
    // fake, or a suspended machine) must not recurse without limit.
    for (let attempt = 0; attempt < 64; attempt++) {
      const now = this.clock.now();
      const timestamps = (this.recentRequests.get(host) ?? []).filter((t) => now - t < windowMs);

      if (timestamps.length < this.requestsPerMinute) {
        timestamps.push(now);
        this.recentRequests.set(host, timestamps);
        return;
      }

      const oldest = timestamps[0]!;
      const waitMs = Math.max(1, windowMs - (now - oldest) + 25);
      this.onLog?.('debug', 'Rate limit reached; waiting', { host, waitMs });
      this.recentRequests.set(host, timestamps);
      await this.clock.sleep(waitMs);
    }

    // Give up waiting rather than blocking the scan indefinitely.
    this.recentRequests.set(host, []);
  }

  private backoffDelay(attempt: number, lastError: unknown): number {
    if (lastError instanceof RetryableHttpError && lastError.retryAfterMs !== null) {
      // Honour the server's own instruction over our own schedule.
      return Math.min(lastError.retryAfterMs, 60_000);
    }
    const base = Math.min(1000 * 2 ** (attempt - 1), 15_000);
    // Jitter avoids synchronising retries across concurrently-scanned sources.
    return base + Math.random() * 400;
  }

  clearCache(): void {
    this.cache.clear();
  }
}

class RetryableHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
  ) {
    super(`Retryable HTTP ${status}`);
    this.name = 'RetryableHttpError';
  }
}

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get('retry-after');
  if (!header) return null;
  const seconds = Number.parseInt(header, 10);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url.slice(0, 60);
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

/** `AbortSignal.any` is not available on every supported runtime. */
function anySignal(signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  }
  return controller.signal;
}
