import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Logger } from '@jobos/shared';
import { JobOsStore } from '@jobos/database';
import { Scanner } from '../apps/desktop/electron/main/services/scanner.js';
import { JobScorer } from '../apps/desktop/electron/main/services/scorer.js';
import { CANDIDATE } from './fixtures/candidate.js';

/**
 * End-to-end coverage of the scan pipeline: fetch → normalise → deduplicate →
 * persist → score.
 *
 * `fetch` is stubbed with the sanitised board fixtures, so this exercises the
 * whole path — including the failure isolation that matters most — without a
 * single network request.
 */

const MIGRATIONS = new URL('../packages/database/migrations', import.meta.url).pathname;

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/sources/${name}.json`, import.meta.url), 'utf8'));

let store: JobOsStore;
let logger: Logger;

beforeEach(() => {
  store = new JobOsStore({ path: ':memory:', migrationsDir: MIGRATIONS });
  logger = new Logger('test', { minLevel: 'error' });
  store.candidate.saveDossier(CANDIDATE);
});

afterEach(() => store.close());

/**
 * A route is always one of three explicit shapes. Earlier this accepted "a body
 * or a descriptor" and quietly serialised bodies as `{}` when the shapes were
 * confused — being explicit removes that whole class of test bug.
 */
type Route =
  { kind: 'json'; body: unknown } | { kind: 'status'; status: number } | { kind: 'networkError' };

const json = (body: unknown): Route => ({ kind: 'json', body });
const httpStatus = (status: number): Route => ({ kind: 'status', status });
const networkError = (): Route => ({ kind: 'networkError' });

interface RouteMap {
  [fragment: string]: Route;
}

/** A fetch stub that routes by URL fragment and records what was requested. */
function stubFetch(routes: RouteMap, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push(url);

    const key = Object.keys(routes).find((fragment) => url.includes(fragment));
    if (!key) return new Response('not found', { status: 404 });

    const route = routes[key]!;
    if (route.kind === 'networkError') throw new TypeError('network unreachable');
    if (route.kind === 'status') return new Response('error', { status: route.status });
    return new Response(JSON.stringify(route.body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

/** Instant sleeps, so retry backoff does not make the suite slow. */
function fastClock() {
  let current = Date.now();
  return {
    now: () => current,
    sleep: async (ms: number) => {
      current += ms;
    },
  };
}

function buildScanner(routes: RouteMap, calls: string[] = []): Scanner {
  const scorer = new JobScorer({ store, logger });
  return new Scanner({
    store,
    logger,
    scorer,
    fetchImpl: stubFetch(routes, calls),
    clock: fastClock(),
  });
}

function seedSources(): void {
  store.sources.save({
    name: 'Ashby Co',
    provider: 'ashby',
    sourceKind: 'employer_ats',
    identifier: 'ashbyco',
  });
  store.sources.save({
    name: 'Lever Co',
    provider: 'lever',
    sourceKind: 'employer_ats',
    identifier: 'leverco',
  });
  store.sources.save({
    name: 'Greenhouse Co',
    provider: 'greenhouse',
    sourceKind: 'employer_ats',
    identifier: 'ghco',
  });
}

describe('scan pipeline', () => {
  it('fetches, normalises, stores, and scores in one pass', async () => {
    seedSources();
    const scanner = buildScanner({
      'posting-api/job-board': json(fixture('ashby')),
      'api.lever.co': json(fixture('lever')),
      'boards-api.greenhouse.io': json(fixture('greenhouse')),
    });

    const summary = await scanner.run();

    expect(summary.status).toBe('completed');
    expect(summary.sourcesSucceeded).toBe(3);
    expect(summary.sourcesFailed).toBe(0);
    expect(summary.jobsAdded).toBeGreaterThan(0);
    expect(store.jobs.count()).toBe(summary.jobsAdded);

    // Every stored job must come out scored and explained.
    expect(store.matches.count()).toBe(store.jobs.count());
    const results = store.jobs.query({ filter: {}, sort: 'fit', limit: 50, offset: 0 });
    for (const item of results.items) {
      expect(item.score).not.toBeNull();
      expect(item.tier).not.toBeNull();
    }

    const detail = store.jobs.getDetail(results.items[0]!.id)!;
    expect(detail.match).not.toBeNull();
    expect(detail.match!.explanation.strengths.length).toBeGreaterThan(0);
    expect(detail.match!.explanation.risks.length).toBeGreaterThan(0);
  });

  it('carries on when one source fails, and records why', async () => {
    seedSources();
    const scanner = buildScanner({
      'posting-api/job-board': json(fixture('ashby')),
      'api.lever.co': httpStatus(500),
      'boards-api.greenhouse.io': json(fixture('greenhouse')),
    });

    const summary = await scanner.run();

    expect(summary.status).toBe('completed');
    expect(summary.sourcesSucceeded).toBe(2);
    expect(summary.sourcesFailed).toBe(1);

    const failure = summary.results.find((r) => !r.ok)!;
    expect(failure.sourceName).toBe('Lever Co');
    expect(failure.error).toMatch(/500/);

    // The failure is recorded against that company, and the others still stored jobs.
    const lever = store.sources.findBySource('lever', 'leverco')!;
    expect(lever.lastError).toMatch(/500/);
    expect(store.jobs.count()).toBeGreaterThan(0);
  });

  it('survives a source that throws a network error', async () => {
    seedSources();
    const scanner = buildScanner({
      'posting-api/job-board': json(fixture('ashby')),
      'api.lever.co': networkError(),
      'boards-api.greenhouse.io': json(fixture('greenhouse')),
    });

    const summary = await scanner.run();
    expect(summary.sourcesSucceeded).toBe(2);
    expect(summary.sourcesFailed).toBe(1);
  });

  it('is idempotent — a second scan updates rather than duplicating', async () => {
    seedSources();
    const routes: RouteMap = {
      'posting-api/job-board': json(fixture('ashby')),
      'api.lever.co': json(fixture('lever')),
      'boards-api.greenhouse.io': json(fixture('greenhouse')),
    };

    const first = await buildScanner(routes).run();
    const countAfterFirst = store.jobs.count();

    const second = await buildScanner(routes).run();

    expect(second.jobsAdded).toBe(0);
    expect(second.jobsUpdated).toBe(first.jobsAdded);
    expect(store.jobs.count()).toBe(countAfterFirst);
  });

  it('closes postings that disappear from a source that answered', async () => {
    store.sources.save({
      name: 'Ashby Co',
      provider: 'ashby',
      sourceKind: 'employer_ats',
      identifier: 'ashbyco',
    });

    const full = fixture('ashby') as { jobs: unknown[] };
    await buildScanner({ 'posting-api/job-board': json(full) }).run();
    const initial = store.jobs.count(true);
    expect(initial).toBeGreaterThan(1);

    // The board now lists only the first job.
    await buildScanner({ 'posting-api/job-board': json({ jobs: full.jobs.slice(0, 1) }) }).run();

    expect(store.jobs.count(true)).toBe(1);
    // The others are closed, not deleted — history is preserved.
    expect(store.jobs.count()).toBe(initial);
  });

  it("does not close a failing source's jobs", async () => {
    store.sources.save({
      name: 'Ashby Co',
      provider: 'ashby',
      sourceKind: 'employer_ats',
      identifier: 'ashbyco',
    });

    await buildScanner({ 'posting-api/job-board': json(fixture('ashby')) }).run();
    const active = store.jobs.count(true);
    expect(active).toBeGreaterThan(0);

    // A 500 tells us nothing about whether those jobs are still open.
    await buildScanner({ 'posting-api/job-board': httpStatus(500) }).run();
    expect(store.jobs.count(true)).toBe(active);
  });

  it('collapses the same role listed on two boards', async () => {
    store.sources.save({
      name: 'Dual Co',
      provider: 'ashby',
      sourceKind: 'employer_ats',
      identifier: 'dual',
    });
    store.sources.save({
      name: 'Dual Co',
      provider: 'lever',
      sourceKind: 'employer_ats',
      identifier: 'dual',
    });

    const shared = {
      title: 'Senior Backend Engineer',
      description: 'Build distributed systems in TypeScript on Node.js with PostgreSQL and Redis.',
      location: 'Columbus, OH',
    };

    const summary = await buildScanner({
      'posting-api/job-board': json({
        jobs: [
          {
            id: 'ashby-1',
            title: shared.title,
            isListed: true,
            location: shared.location,
            descriptionPlain: shared.description,
            publishedAt: '2026-08-20T00:00:00.000Z',
            jobUrl: 'https://jobs.ashbyhq.com/dual/ashby-1',
            applyUrl: 'https://jobs.ashbyhq.com/dual/ashby-1/application',
          },
        ],
      }),
      'api.lever.co': json([
        {
          id: 'lever-1',
          text: shared.title,
          descriptionPlain: shared.description,
          categories: { location: shared.location },
          createdAt: 1755648000000,
          hostedUrl: 'https://jobs.lever.co/dual/lever-1',
        },
      ]),
    }).run();

    expect(summary.jobsAdded).toBe(1);
    expect(store.jobs.count()).toBe(1);

    const job = store.jobs.query({ filter: {}, sort: 'fit', limit: 1, offset: 0 }).items[0]!;
    const detail = store.jobs.getDetail(job.id)!;
    // Both boards are recorded; only one of them owns the canonical record.
    expect(detail.occurrences).toHaveLength(2);
    expect(detail.occurrences.filter((o) => o.isCanonical)).toHaveLength(1);
  });

  /**
   * A publisher's stated minimum interval is a condition of using their feed,
   * not a preference of ours, so a hand-picked single-source scan must not be
   * able to click past it.
   */
  it('honours a publisher rate floor even on an explicitly requested scan', async () => {
    const remotive = store.sources.save({
      name: 'Remotive',
      provider: 'remotive',
      sourceKind: 'aggregate_api',
      identifier: 'software-dev',
      minScanIntervalMinutes: 360,
    });
    // Pretend it succeeded a minute ago.
    store.sources.recordScanResult(remotive.id, { ok: true, jobCount: 5, error: null });

    const scanner = buildScanner({});
    await expect(scanner.run({ sourceIds: [remotive.id] })).rejects.toThrow(/how often/i);
  });

  it('explains that a discovery source is not scanned rather than failing vaguely', async () => {
    const discovery = store.sources.save({
      name: 'HiringCafe',
      provider: 'hiringcafe',
      sourceKind: 'discovery',
      identifier: 'hiringcafe',
    });

    const scanner = buildScanner({});
    await expect(scanner.run({ sourceIds: [discovery.id] })).rejects.toThrow(/Open search/i);
  });

  it('refuses to run two scans at once', async () => {
    seedSources();
    const scanner = buildScanner({
      'posting-api/job-board': json(fixture('ashby')),
      'api.lever.co': json(fixture('lever')),
      'boards-api.greenhouse.io': json(fixture('greenhouse')),
    });

    const first = scanner.run();
    await expect(scanner.run()).rejects.toThrow(/already running/i);
    await first;
  });

  it('reports a clear error when nothing is enabled', async () => {
    const scanner = buildScanner({});
    await expect(scanner.run()).rejects.toThrow(/no sources are enabled/i);
  });

  it('scans a single company on request', async () => {
    seedSources();
    const calls: string[] = [];
    const ashby = store.sources.findBySource('ashby', 'ashbyco')!;

    await buildScanner(
      {
        'posting-api/job-board': json(fixture('ashby')),
        'api.lever.co': json(fixture('lever')),
        'boards-api.greenhouse.io': json(fixture('greenhouse')),
      },
      calls,
    ).run({ sourceIds: [ashby.id] });

    expect(calls.every((url) => url.includes('ashbyhq'))).toBe(true);
  });

  it('records the run in scan history', async () => {
    seedSources();
    await buildScanner({
      'posting-api/job-board': json(fixture('ashby')),
      'api.lever.co': json(fixture('lever')),
      'boards-api.greenhouse.io': json(fixture('greenhouse')),
    }).run();

    const history = store.scans.history();
    expect(history).toHaveLength(1);
    expect(history[0]!.status).toBe('completed');
    expect(history[0]!.results).toHaveLength(3);
    expect(store.scans.lastSuccessfulAt()).not.toBeNull();
  });

  it('emits progress through to completion', async () => {
    seedSources();
    const phases: string[] = [];
    const scorer = new JobScorer({ store, logger });
    const scanner = new Scanner({
      store,
      logger,
      scorer,
      fetchImpl: stubFetch({
        'posting-api/job-board': json(fixture('ashby')),
        'api.lever.co': json(fixture('lever')),
        'boards-api.greenhouse.io': json(fixture('greenhouse')),
      }),
      clock: fastClock(),
      onProgress: (event) => phases.push(event.phase),
    });

    await scanner.run();

    expect(phases[0]).toBe('starting');
    expect(phases).toContain('source');
    expect(phases).toContain('scoring');
    expect(phases.at(-1)).toBe('done');
    expect(scanner.isRunning).toBe(false);
  });

  it('stores jobs even with no candidate profile, just unscored', async () => {
    // A fresh install discovers jobs before a resume is imported.
    store.raw.prepare('DELETE FROM candidate_profiles').run();
    store.sources.save({
      name: 'Ashby Co',
      provider: 'ashby',
      sourceKind: 'employer_ats',
      identifier: 'ashbyco',
    });

    const summary = await buildScanner({ 'posting-api/job-board': json(fixture('ashby')) }).run();

    expect(summary.jobsAdded).toBeGreaterThan(0);
    expect(store.matches.count()).toBe(0);
    const items = store.jobs.query({ filter: {}, sort: 'newest', limit: 5, offset: 0 }).items;
    expect(items[0]!.score).toBeNull();
  });
});

describe('testSource', () => {
  it('reports a working board without storing anything', async () => {
    const scanner = buildScanner({ 'posting-api/job-board': json(fixture('ashby')) });
    const result = await scanner.testSource('ashby', 'ashbyco');

    expect(result.ok).toBe(true);
    expect(result.jobCount).toBeGreaterThan(0);
    expect(result.sampleTitles.length).toBeGreaterThan(0);
    expect(store.jobs.count()).toBe(0);
  });

  it('reports a failure without throwing', async () => {
    const scanner = buildScanner({ 'posting-api/job-board': httpStatus(404) });
    const result = await scanner.testSource('ashby', 'nope');

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/404/);
  });

  it('distinguishes an empty board from a broken one', async () => {
    const scanner = buildScanner({ 'posting-api/job-board': json({ jobs: [] }) });
    const result = await scanner.testSource('ashby', 'empty');

    expect(result.ok).toBe(true);
    expect(result.jobCount).toBe(0);
    expect(result.error).toMatch(/no open positions/i);
  });
});

describe('rescoring', () => {
  it('re-scores every stored job when the profile changes', async () => {
    store.sources.save({
      name: 'Ashby Co',
      provider: 'ashby',
      sourceKind: 'employer_ats',
      identifier: 'ashbyco',
    });
    await buildScanner({ 'posting-api/job-board': json(fixture('ashby')) }).run();

    const before = store.jobs.query({ filter: {}, sort: 'fit', limit: 1, offset: 0 }).items[0]!;

    // Claiming a degree removes the degree penalty from any gated posting.
    store.candidate.updateProfile({ hasCompletedBachelors: true });
    const scored = new JobScorer({ store, logger }).scoreAll();

    expect(scored).toBe(store.jobs.count());
    const after = store.jobs.query({ filter: {}, sort: 'fit', limit: 1, offset: 0 }).items[0]!;
    expect(after.score).not.toBeNull();
    expect(before.score).not.toBeNull();
  });
});
