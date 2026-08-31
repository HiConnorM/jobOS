import type {
  Logger,
  MetroArea,
  NormalizedJob,
  ScanProgressEvent,
  ScanRunSummary,
  ScanSourceResult,
  SourceConfig,
} from '@jobos/shared';
import { AppError, errorMessage } from '@jobos/shared';
import type { JobOsStore } from '@jobos/database';
import { HttpClient, findAdapter, type Clock, type SourceCredentials } from '@jobos/job-sources';
import type { JobScorer } from './scorer.js';

export interface ScannerOptions {
  store: JobOsStore;
  logger: Logger;
  scorer: JobScorer;
  onProgress?: (event: ScanProgressEvent) => void;
  /** Injected in tests so the scan pipeline can run offline. */
  fetchImpl?: typeof fetch;
  /** Injected in tests so retry backoff does not actually sleep. */
  clock?: Clock;
  /** Keys for optional providers such as USAJOBS. */
  credentials?: SourceCredentials;
}

/**
 * Runs a scan across the enabled company sources.
 *
 * The central guarantee is isolation: one broken source must never stop the
 * scan. Each company is fetched, normalised, and persisted independently, its
 * failure is recorded against that company, and the run continues. A scan that
 * aborts on the first 500 would make the whole registry unusable.
 */
export class Scanner {
  private readonly store: JobOsStore;
  private readonly logger: Logger;
  private readonly scorer: JobScorer;
  private readonly onProgress: ScannerOptions['onProgress'];
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly clock: Clock | undefined;
  private credentials: SourceCredentials | undefined;

  private controller: AbortController | null = null;
  private currentRunId: number | null = null;
  private lastProgress: ScanProgressEvent | null = null;

  constructor(options: ScannerOptions) {
    this.store = options.store;
    this.logger = options.logger.child('scanner');
    this.scorer = options.scorer;
    this.onProgress = options.onProgress;
    this.fetchImpl = options.fetchImpl;
    this.clock = options.clock;
    this.credentials = options.credentials;
  }

  /** Update provider credentials without rebuilding the scanner. */
  setCredentials(credentials: SourceCredentials | undefined): void {
    this.credentials = credentials;
  }

  get isRunning(): boolean {
    return this.controller !== null;
  }

  get progress(): ScanProgressEvent | null {
    return this.lastProgress;
  }

  cancel(): boolean {
    if (!this.controller) return false;
    this.logger.info('Scan cancellation requested');
    this.controller.abort();
    return true;
  }

  async run(options: { sourceIds?: number[] } = {}): Promise<ScanRunSummary> {
    if (this.controller) {
      throw new AppError('CONFLICT', 'A scan is already running');
    }

    const settings = this.store.settings.getAll();
    const metros = settings.metroAreas;

    const allSources = this.store.sources.listEnabled();
    const requested = options.sourceIds?.length
      ? allSources.filter((s) => options.sourceIds!.includes(s.id))
      : allSources;

    // Discovery sources have nothing to fetch, and a keyed provider without a
    // key would fail every scan — both are skipped rather than reported as
    // errors the user cannot act on.
    //
    // `isDueForScan` is applied even when the user asked for one source by
    // hand. It enforces only the publisher's own stated minimum interval, which
    // is a condition of using their feed rather than a preference of ours — a
    // Scan button that could be clicked past it would breach their terms.
    const skipped = { discovery: 0, needsKey: 0, tooSoon: 0 };
    const sources = requested.filter((source) => {
      if (source.sourceKind === 'discovery') {
        skipped.discovery++;
        return false;
      }
      if (source.requiresApiKey && !this.credentials?.usajobs?.apiKey) {
        skipped.needsKey++;
        return false;
      }
      if (!this.store.sources.isDueForScan(source)) {
        skipped.tooSoon++;
        return false;
      }
      return true;
    });

    if (sources.length === 0) {
      throw new AppError('VALIDATION', describeNothingToScan(requested.length, skipped));
    }

    this.controller = new AbortController();
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    const runId = this.store.scans.start(sources.length);
    this.currentRunId = runId;

    const http = new HttpClient({
      requestsPerMinute: settings.requestsPerMinute,
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      ...(this.clock ? { clock: this.clock } : {}),
      onLog: (level, message, context) => this.logger[level](message, context),
    });

    const results: ScanSourceResult[] = [];
    let jobsFetched = 0;
    let jobsAdded = 0;
    let jobsUpdated = 0;
    let jobsPromoted = 0;
    const scannedSourceIds: number[] = [];
    let cancelled = false;

    this.emitProgress({
      runId,
      phase: 'starting',
      completed: 0,
      total: sources.length,
      currentSource: null,
      jobsAdded: 0,
      jobsUpdated: 0,
      errors: 0,
    });
    this.logger.info('Scan started', { runId, sources: sources.length });

    for (const [index, source] of sources.entries()) {
      if (this.controller.signal.aborted) {
        cancelled = true;
        break;
      }

      this.emitProgress({
        runId,
        phase: 'source',
        completed: index,
        total: sources.length,
        currentSource: source.name,
        jobsAdded,
        jobsUpdated,
        errors: results.filter((r) => !r.ok).length,
      });

      const result = await this.scanSource(source, {
        http,
        metros,
        signal: this.controller.signal,
      });
      results.push(result);

      if (result.ok) {
        scannedSourceIds.push(source.id);
        jobsFetched += result.fetched;
        jobsAdded += result.added;
        jobsUpdated += result.updated;
        jobsPromoted += result.promotions;
      }

      this.store.sources.recordScanResult(source.id, {
        ok: result.ok,
        jobCount: result.fetched,
        error: result.error,
      });
    }

    // Only close postings from sources that actually answered. A source that
    // errored tells us nothing about whether its jobs are still open.
    this.emitProgress({
      runId,
      phase: 'finalizing',
      completed: sources.length,
      total: sources.length,
      currentSource: null,
      jobsAdded,
      jobsUpdated,
      errors: results.filter((r) => !r.ok).length,
    });
    const jobsClosed = cancelled ? 0 : this.store.jobs.closeMissing(scannedSourceIds, startedAt);

    this.emitProgress({
      runId,
      phase: 'scoring',
      completed: sources.length,
      total: sources.length,
      currentSource: null,
      jobsAdded,
      jobsUpdated,
      errors: results.filter((r) => !r.ok).length,
    });
    let scored = 0;
    try {
      scored = this.scorer.scoreAll();
    } catch (err) {
      this.logger.error('Scoring pass failed', { error: errorMessage(err) });
    }

    const durationMs = Date.now() - startedMs;
    const summary = this.store.scans.finish(runId, {
      status: cancelled ? 'cancelled' : 'completed',
      sourcesSucceeded: results.filter((r) => r.ok).length,
      sourcesFailed: results.filter((r) => !r.ok).length,
      jobsFetched,
      jobsAdded,
      jobsUpdated,
      jobsClosed,
      jobsPromoted,
      durationMs,
      results,
    });

    this.logger.info('Scan finished', {
      runId,
      durationMs,
      jobsFetched,
      jobsAdded,
      jobsUpdated,
      jobsClosed,
      jobsPromoted,
      scored,
      failed: summary.sourcesFailed,
    });

    this.emitProgress({
      runId,
      phase: 'done',
      completed: sources.length,
      total: sources.length,
      currentSource: null,
      jobsAdded,
      jobsUpdated,
      errors: summary.sourcesFailed,
    });

    this.controller = null;
    this.currentRunId = null;
    this.store.logs.trim();

    return summary;
  }

  /**
   * Fetch and persist one company's postings. Never throws: a failure becomes
   * a recorded result so the caller can carry on to the next source.
   */
  private async scanSource(
    source: SourceConfig,
    context: { http: HttpClient; metros: MetroArea[]; signal: AbortSignal },
  ): Promise<ScanSourceResult> {
    const startedMs = Date.now();
    const base: ScanSourceResult = {
      sourceId: source.id,
      sourceName: source.name,
      provider: source.provider,
      ok: false,
      fetched: 0,
      added: 0,
      updated: 0,
      duplicates: 0,
      promotions: 0,
      error: null,
      durationMs: 0,
    };

    const adapter = findAdapter(source);
    if (!adapter) {
      return {
        ...base,
        error: `No adapter for provider "${source.provider}"`,
        durationMs: Date.now() - startedMs,
      };
    }

    let jobs: NormalizedJob[];
    try {
      jobs = await adapter.fetchJobs(source, {
        http: context.http,
        metros: context.metros,
        signal: context.signal,
        ...(this.credentials ? { credentials: this.credentials } : {}),
      });
    } catch (err) {
      const message = errorMessage(err);
      this.logger.warn('Source scan failed', {
        company: source.name,
        provider: source.provider,
        error: message,
      });
      return { ...base, error: message, durationMs: Date.now() - startedMs };
    }

    let added = 0;
    let updated = 0;
    let duplicates = 0;
    let promotions = 0;
    let persistErrors = 0;

    for (const job of jobs) {
      try {
        const metroIds = [
          ...new Set(job.locations.map((l) => l.metroId).filter((id): id is string => id !== null)),
        ];

        // The employer comes from the posting, not from the source. For an
        // aggregate board this is the whole point: a Microsoft job found on
        // Remote OK belongs to Microsoft.
        const employer = this.store.employers.resolve({
          name: job.employerName,
          domain: job.employerDomain ?? null,
          careerPageUrl: job.employerCareerUrl ?? null,
        });

        const outcome = this.store.jobs.upsert(job, {
          employerId: employer.id,
          sourceConfigId: source.id,
          sourcePriority: job.priority ?? source.priority,
          metroIds,
        });

        if (outcome.outcome === 'added') added++;
        else if (outcome.outcome === 'updated') updated++;
        else if (outcome.outcome === 'promoted') {
          promotions++;
          updated++;
        } else duplicates++;
      } catch (err) {
        // One malformed posting must not discard the rest of the board.
        persistErrors++;
        this.logger.warn('Could not store a posting', {
          company: source.name,
          externalId: job.externalId,
          error: errorMessage(err),
        });
      }
    }

    this.logger.info('Source scanned', {
      company: source.name,
      provider: source.provider,
      fetched: jobs.length,
      added,
      updated,
      duplicates,
      persistErrors,
    });

    return {
      ...base,
      ok: true,
      fetched: jobs.length,
      added,
      updated,
      duplicates,
      promotions,
      error: persistErrors > 0 ? `${persistErrors} posting(s) could not be stored` : null,
      durationMs: Date.now() - startedMs,
    };
  }

  /** Fetch a source without persisting anything — the "Test source" action. */
  async testSource(
    provider: string,
    identifier: string,
  ): Promise<{
    ok: boolean;
    jobCount: number;
    sampleTitles: string[];
    error: string | null;
    durationMs: number;
  }> {
    const startedMs = Date.now();
    const settings = this.store.settings.getAll();
    const adapter = findAdapter({ provider: provider as SourceConfig['provider'] });

    if (!adapter) {
      return {
        ok: false,
        jobCount: 0,
        sampleTitles: [],
        error: `No adapter for "${provider}"`,
        durationMs: 0,
      };
    }

    const http = new HttpClient({
      requestsPerMinute: settings.requestsPerMinute,
      ...(this.fetchImpl ? { fetchImpl: this.fetchImpl } : {}),
      ...(this.clock ? { clock: this.clock } : {}),
      onLog: (level, message, ctx) => this.logger[level](message, ctx),
    });

    try {
      const jobs = await adapter.fetchJobs(
        {
          id: -1,
          name: identifier,
          provider: provider as SourceConfig['provider'],
          sourceKind: 'aggregate_api',
          identifier,
          employerId: null,
          enabled: true,
          priority: 70,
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
          createdAt: new Date().toISOString(),
        },
        {
          http,
          metros: settings.metroAreas,
          immediate: true,
          ...(this.credentials ? { credentials: this.credentials } : {}),
        },
      );
      return {
        ok: true,
        jobCount: jobs.length,
        sampleTitles: jobs.slice(0, 5).map((j) => j.title),
        error: jobs.length === 0 ? 'The board responded but listed no open positions' : null,
        durationMs: Date.now() - startedMs,
      };
    } catch (err) {
      return {
        ok: false,
        jobCount: 0,
        sampleTitles: [],
        error: errorMessage(err),
        durationMs: Date.now() - startedMs,
      };
    }
  }

  private emitProgress(event: ScanProgressEvent): void {
    this.lastProgress = event;
    this.onProgress?.(event);
  }

  get runId(): number | null {
    return this.currentRunId;
  }
}

/**
 * Say why a scan found nothing to do.
 *
 * "Nothing to scan" has four quite different causes, and telling the user which
 * one applies is the difference between an actionable message and a dead end —
 * especially "wait, this board caps how often we may ask", which is not a
 * failure at all.
 */
function describeNothingToScan(
  requested: number,
  skipped: { discovery: number; needsKey: number; tooSoon: number },
): string {
  if (requested === 0) {
    return 'No sources are enabled. Enable one on the Sources screen.';
  }
  if (skipped.tooSoon > 0) {
    return `Nothing to scan yet — ${skipped.tooSoon === 1 ? 'that source caps' : 'those sources cap'} how often they may be fetched, and the interval has not elapsed. Try again later, or scan a different source.`;
  }
  if (skipped.needsKey > 0) {
    return 'That source needs an API key. Add one under Settings → Federal jobs (USAJOBS).';
  }
  if (skipped.discovery > 0) {
    return 'Discovery sources are not scanned automatically. Use “Open search”, then import a job by URL.';
  }
  return 'No sources are due for a scan right now.';
}
