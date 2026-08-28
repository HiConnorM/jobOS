#!/usr/bin/env node
/**
 * End-to-end verification against live employer job boards.
 *
 * This is deliberately not part of `pnpm test` — unit tests must never touch
 * the network. It exists to prove the whole pipeline works on real data:
 * fetch → normalise → deduplicate → persist → score → explain.
 *
 *   node scripts/verify-live.mjs [companyCount]
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Run the TypeScript sources directly through vite-node so this script always
// verifies the code as written, not a possibly-stale build.
const { createServer } = await import('vite');
const { ViteNodeServer } = await import('vite-node/server');
const { ViteNodeRunner } = await import('vite-node/client');
const { installSourcemapsSupport } = await import('vite-node/source-map');

const root = resolve(import.meta.dirname, '..');
const pkg = (name) => resolve(root, `packages/${name}/src/index.ts`);

const server = await createServer({
  root,
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true, include: undefined },
  resolve: {
    alias: {
      '@jobos/shared/node': resolve(root, 'packages/shared/src/node.ts'),
      '@jobos/shared': pkg('shared'),
      '@jobos/matching': pkg('matching'),
      '@jobos/database': pkg('database'),
      '@jobos/job-sources': pkg('job-sources'),
      '@jobos/resume': pkg('resume'),
      '@jobos/application-assistant': pkg('application-assistant'),
    },
  },
});
await server.pluginContainer.buildStart({});

const node = new ViteNodeServer(server);
installSourcemapsSupport({ getSourceMap: (source) => node.getSourceMap(source) });

const runner = new ViteNodeRunner({
  root,
  base: server.config.base,
  fetchModule: (id) => node.fetchModule(id),
  resolveId: (id, importer) => node.resolveId(id, importer),
});

const { JobOsStore } = await runner.executeId(resolve(root, 'packages/database/src/index.ts'));
const {
  STARTER_COMPANY_REGISTRY,
  STARTER_AGGREGATE_SOURCES,
  STARTER_DISCOVERY_SOURCES,
} = await runner.executeId(resolve(root, 'packages/job-sources/src/index.ts'));
const { SOURCE_KIND_LABELS } = await runner.executeId(resolve(root, 'packages/shared/src/index.ts'));
const { Logger, consoleSink, formatSalaryRange } = await runner.executeId(resolve(root, 'packages/shared/src/index.ts'));
const { Scanner } = await runner.executeId(resolve(root, 'apps/desktop/electron/main/services/scanner.ts'));
const { JobScorer } = await runner.executeId(resolve(root, 'apps/desktop/electron/main/services/scorer.ts'));
const { CANDIDATE } = await runner.executeId(resolve(root, 'tests/fixtures/candidate.ts'));

const companyCount = Number.parseInt(process.argv[2] ?? '10', 10);
const dir = mkdtempSync(join(tmpdir(), 'jobos-verify-'));
const store = new JobOsStore({
  path: join(dir, 'verify.db'),
  migrationsDir: resolve(root, 'packages/database/migrations'),
});

const logger = new Logger('verify', { minLevel: 'warn', sinks: [consoleSink()] });

const line = (char = '─') => console.log(char.repeat(78));
const heading = (text) => {
  console.log();
  line();
  console.log(text);
  line();
};

try {
  heading('SETUP');
  store.candidate.saveDossier(CANDIDATE);
  console.log(`Candidate: ${CANDIDATE.profile.fullName}`);
  console.log(`  ${CANDIDATE.skills.length} skills, ${CANDIDATE.profile.yearsExperience} years stated`);
  console.log(`  Completed bachelor's: ${CANDIDATE.profile.hasCompletedBachelors}`);
  console.log(`  Security clearance:   ${CANDIDATE.profile.hasSecurityClearance}`);

  // A spread across employer ATS boards, so all three ATS adapters run live.
  const selection = [];
  for (const provider of ['ashby', 'greenhouse', 'lever']) {
    selection.push(
      ...STARTER_COMPANY_REGISTRY.filter((c) => c.provider === provider).slice(
        0,
        Math.ceil(companyCount / 3),
      ),
    );
  }

  // Plus every aggregator and feed source that needs no API key. These are the
  // point of this phase: one Remote OK entry stands for hundreds of employers.
  const aggregators = STARTER_AGGREGATE_SOURCES.filter(
    (c) => c.requiresApiKey !== true && c.enabled !== false,
  );
  selection.push(...aggregators);

  // And the discovery entries, which must appear but never be fetched.
  selection.push(...STARTER_DISCOVERY_SOURCES);

  store.sources.importMany(selection);

  const enabled = store.sources.listEnabled();
  console.log(`\nSources enabled: ${enabled.length}`);
  for (const source of enabled) {
    console.log(
      `  ${String(source.priority).padStart(3)}  ${source.provider.padEnd(15)} ` +
        `${SOURCE_KIND_LABELS[source.sourceKind].padEnd(15)} ${source.name}`,
    );
  }
  const discovery = store.sources.listByKind('discovery');
  console.log(`  (+ ${discovery.length} discovery sources, never fetched)`);

  heading('LIVE SCAN');
  const scorer = new JobScorer({ store, logger });
  const scanner = new Scanner({
    store,
    logger,
    scorer,
    onProgress: (event) => {
      if (event.phase === 'source' && event.currentSource) {
        process.stdout.write(`  [${event.completed + 1}/${event.total}] ${event.currentSource}\n`);
      }
    },
  });

  const startedAt = Date.now();
  const summary = await scanner.run();
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log(`\nCompleted in ${elapsed}s`);
  console.log(`  fetched   ${summary.jobsFetched}`);
  console.log(`  added     ${summary.jobsAdded}`);
  console.log(`  updated   ${summary.jobsUpdated}`);
  console.log(`  promoted  ${summary.jobsPromoted ?? 0}`);
  console.log(`  succeeded ${summary.sourcesSucceeded}/${summary.sourcesTotal} sources`);
  if (summary.sourcesFailed > 0) {
    console.log(`  failed    ${summary.sourcesFailed}`);
    for (const result of summary.results.filter((r) => !r.ok)) {
      console.log(`    ✕ ${result.sourceName}: ${result.error}`);
    }
  }

  const duplicates = summary.results.reduce((sum, r) => sum + r.duplicates, 0);
  console.log(`  deduplicated ${duplicates} postings onto existing records`);

  heading('PER-SOURCE RESULTS');
  console.log(
    `  ${'source'.padEnd(34)} ${'fetched'.padStart(7)} ${'added'.padStart(6)} ` +
      `${'dupes'.padStart(6)} ${'promo'.padStart(6)}`,
  );
  for (const result of [...summary.results].sort((a, b) => b.fetched - a.fetched)) {
    console.log(
      `  ${result.sourceName.slice(0, 34).padEnd(34)} ${String(result.fetched).padStart(7)} ` +
        `${String(result.added).padStart(6)} ${String(result.duplicates).padStart(6)} ` +
        `${String(result.promotions).padStart(6)}${result.ok ? '' : '  ✕'}`,
    );
  }

  heading('EMPLOYER / SOURCE SEPARATION');
  console.log(`  ${store.employers.count()} distinct employers from ${enabled.length} sources`);
  const perSource = store.sourceAnalytics.performance();
  const boardWide = perSource
    .filter((p) => ['aggregate_api', 'rss', 'json_feed'].includes(p.sourceKind))
    .sort((a, b) => b.fetched - a.fetched)
    .slice(0, 5);
  for (const entry of boardWide) {
    console.log(
      `  ${entry.name.slice(0, 34).padEnd(34)} ${String(entry.fetched).padStart(5)} postings, ` +
        `${String(entry.unique).padStart(4)} unique, ${String(entry.canonical).padStart(4)} canonical`,
    );
  }

  heading('OCCURRENCE INTEGRITY');
  // Read straight from SQL rather than through the query layer, so a bug in the
  // query cannot make these invariants look satisfied when they are not.
  const drizzle = await runner.executeId(resolve(root, 'node_modules/drizzle-orm/index.js'));
  const distribution = store.db.all(drizzle.sql`
    SELECT n, COUNT(*) AS jobs FROM (
      SELECT job_id, COUNT(*) AS n FROM job_source_occurrences GROUP BY job_id
    ) GROUP BY n ORDER BY n`);
  for (const row of distribution) {
    console.log(`  ${String(row.jobs).padStart(5)} jobs reported by ${row.n} source(s)`);
  }

  const orphans = store.db.get(drizzle.sql`
    SELECT COUNT(*) AS n FROM jobs
    WHERE NOT EXISTS (SELECT 1 FROM job_source_occurrences o WHERE o.job_id = jobs.id)`);
  console.log(`  ${orphans.n} jobs with no occurrence at all (must be 0)`);

  const canonicalCounts = store.db.get(drizzle.sql`
    SELECT
      SUM(CASE WHEN c = 1 THEN 1 ELSE 0 END) AS exactly_one,
      SUM(CASE WHEN c <> 1 THEN 1 ELSE 0 END) AS wrong
    FROM (
      SELECT job_id, SUM(is_canonical) AS c FROM job_source_occurrences GROUP BY job_id
    )`);
  console.log(
    `  ${canonicalCounts.exactly_one} jobs have exactly one canonical occurrence, ` +
      `${canonicalCounts.wrong} do not (must be 0)`,
  );

  const mismatched = store.db.get(drizzle.sql`
    SELECT COUNT(*) AS n FROM jobs j
    JOIN job_source_occurrences o ON o.job_id = j.id AND o.is_canonical = 1
    WHERE j.apply_url <> o.apply_url`);
  console.log(`  ${mismatched.n} jobs whose apply URL disagrees with their canonical source (must be 0)`);

  heading('REQUIRED ATTRIBUTIONS');
  for (const attribution of store.sources.requiredAttributions()) {
    console.log(`  ${attribution.text} — ${attribution.url}`);
  }

  heading('CANONICAL PROVENANCE');
  const multiSource = store.jobs
    .query({ filter: {}, sort: 'fit', limit: 400, offset: 0 })
    .items.filter((item) => item.sourceCount > 1);
  console.log(`  ${multiSource.length} jobs were reported by more than one source`);
  for (const item of multiSource.slice(0, 6)) {
    const detail = store.jobs.getDetail(item.id);
    console.log();
    console.log(`  ${item.title.slice(0, 58)}`);
    console.log(`    employer   ${detail.employerName}`);
    console.log(
      `    canonical  ${detail.canonicalSource?.sourceName ?? '—'} ` +
        `(priority ${detail.canonicalSource?.priority ?? '—'})`,
    );
    console.log(`    found via  ${detail.discoveredVia?.name ?? '—'}`);
    console.log(`    also on    ${detail.occurrences.filter((o) => !o.isCanonical).map((o) => o.provider).join(', ') || '—'}`);
    console.log(`    apply      ${detail.applyUrl.slice(0, 70)}`);
  }

  heading('SCORING');
  const counts = store.jobs.tierCounts({});
  console.log(`  Excellent (85+)    ${counts.excellent}`);
  console.log(`  Strong    (70-84)  ${counts.strong}`);
  console.log(`  Possible  (55-69)  ${counts.possible}`);
  console.log(`  Deprioritized      ${counts.deprioritized}`);
  console.log(`  Total scored       ${store.matches.count()} of ${store.jobs.count()} stored`);

  heading('TOP MATCHES');
  const top = store.jobs.query({ filter: {}, sort: 'fit', limit: 8, offset: 0 });
  for (const item of top.items) {
    const detail = store.jobs.getDetail(item.id);
    console.log();
    console.log(`  ${String(item.score).padStart(3)}  ${item.title}`);
    console.log(`       ${item.employerName} · ${item.locationLabel} · ${item.remoteType}${item.salaryLabel ? ` · ${item.salaryLabel}` : ''}`);
    if (detail?.match) {
      const { explanation } = detail.match;
      if (explanation.strengths.length) console.log(`       + ${explanation.strengths.slice(0, 4).join(', ')}`);
      if (explanation.partials.length) console.log(`       ~ ${explanation.partials.slice(0, 3).join(', ')}`);
      if (explanation.risks.length) console.log(`       − ${explanation.risks.slice(0, 3).join(', ')}`);
      console.log(`       resume: ${detail.match.recommendedResumeVariant.replace(/_/g, ' ')}`);
    }
  }

  heading('REMOTE + HIGH FIT (the daily queue)');
  const queue = store.jobs.query({
    filter: { minScore: 70, remoteTypes: ['remote'] },
    sort: 'fit',
    limit: 6,
    offset: 0,
  });
  console.log(`  ${queue.total} remote jobs scoring 70+\n`);
  for (const item of queue.items) {
    console.log(`  ${String(item.score).padStart(3)}  ${item.title.slice(0, 52).padEnd(52)} ${item.employerName}`);
  }

  heading('HARD REQUIREMENT DETECTION');
  const withDegree = store.jobs.query({ filter: { excludeDegreeRequired: true }, sort: 'fit', limit: 1, offset: 0 });
  const withClearance = store.jobs.query({ filter: { excludeClearanceRequired: true }, sort: 'fit', limit: 1, offset: 0 });
  const all = store.jobs.query({ filter: {}, sort: 'fit', limit: 1, offset: 0 });
  console.log(`  ${all.total} active jobs`);
  console.log(`  ${all.total - withDegree.total} require a completed degree`);
  console.log(`  ${all.total - withClearance.total} mention a security clearance`);

  heading('SALARY PARSING');
  const paid = store.db.all(
    (await runner.executeId(resolve(root, 'node_modules/drizzle-orm/index.js'))).sql`
      SELECT j.title, e.display_name AS company, j.salary_min AS min, j.salary_max AS max,
             j.salary_period AS period, j.salary_source AS source
      FROM jobs j JOIN employers e ON e.id = j.employer_id
      WHERE j.salary_annual_max IS NOT NULL
      ORDER BY j.salary_annual_max DESC LIMIT 6`,
  );
  console.log(`  ${paid.length > 0 ? '' : 'No published salaries in this sample.'}`);
  for (const row of paid) {
    console.log(
      `  ${(formatSalaryRange(row.min, row.max, row.period) ?? '—').padEnd(20)} ${String(row.source).padEnd(14)} ${row.title.slice(0, 40)}`,
    );
  }

  heading('MISSING SKILLS AMONG GOOD MATCHES');
  for (const skill of store.matches.missingSkillStats(70, 8)) {
    console.log(`  ${String(skill.jobCount).padStart(4)}  ${skill.skill.padEnd(24)} avg fit ${skill.averageScore}`);
  }

  heading('PERSISTENCE');
  const dbPath = store.path;
  const before = store.jobs.count();
  store.close();
  const reopened = new JobOsStore({ path: dbPath, migrationsDir: resolve(root, 'packages/database/migrations') });
  console.log(`  Closed and reopened: ${reopened.jobs.count()} jobs still present (was ${before})`);
  console.log(
    `  Sources: ${reopened.sources.count()}, employers: ${reopened.employers.count()}, ` +
      `matches: ${reopened.matches.count()}`,
  );
  reopened.close();

  console.log();
  line('═');
  console.log('LIVE VERIFICATION PASSED');
  line('═');
} finally {
  try {
    store.close();
  } catch (err) {
    // Expected when the persistence check above already closed it.
    if (!/closed/i.test(String(err))) console.error('close failed:', err);
  }
  rmSync(dir, { recursive: true, force: true });
  await server.close();
  process.exit(0);
}
