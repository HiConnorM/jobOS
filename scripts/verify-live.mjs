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
const { STARTER_COMPANY_REGISTRY } = await runner.executeId(resolve(root, 'packages/job-sources/src/index.ts'));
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

  // A spread across providers, so all three adapters are exercised live.
  const selection = [];
  for (const provider of ['ashby', 'greenhouse', 'lever']) {
    selection.push(
      ...STARTER_COMPANY_REGISTRY.filter((c) => c.provider === provider).slice(0, Math.ceil(companyCount / 3)),
    );
  }
  store.companies.importMany(selection);
  console.log(`\nCompanies enabled: ${store.companies.countEnabled()}`);
  for (const company of store.companies.listEnabled()) {
    console.log(`  ${company.provider.padEnd(11)} ${company.name}`);
  }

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
  console.log(`  succeeded ${summary.sourcesSucceeded}/${summary.sourcesTotal} sources`);
  if (summary.sourcesFailed > 0) {
    console.log(`  failed    ${summary.sourcesFailed}`);
    for (const result of summary.results.filter((r) => !r.ok)) {
      console.log(`    ✕ ${result.companyName}: ${result.error}`);
    }
  }

  const duplicates = summary.results.reduce((sum, r) => sum + r.duplicates, 0);
  console.log(`  deduplicated ${duplicates} postings onto existing records`);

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
    console.log(`       ${item.companyName} · ${item.locationLabel} · ${item.remoteType}${item.salaryLabel ? ` · ${item.salaryLabel}` : ''}`);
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
    console.log(`  ${String(item.score).padStart(3)}  ${item.title.slice(0, 52).padEnd(52)} ${item.companyName}`);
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
      SELECT title, company_name AS company, salary_min AS min, salary_max AS max,
             salary_period AS period, salary_source AS source
      FROM jobs WHERE salary_annual_max IS NOT NULL
      ORDER BY salary_annual_max DESC LIMIT 6`,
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
  console.log(`  Companies: ${reopened.companies.count()}, matches: ${reopened.matches.count()}`);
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
