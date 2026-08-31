#!/usr/bin/env node
/**
 * Smoke-test the packaged application.
 *
 * `pnpm test` proves the source is correct; this proves the *bundle* is. They
 * are different claims, and the gap between them is where packaging bugs live:
 * a native addon compiled for the wrong ABI, migrations that were never copied
 * into Resources, a path that resolved during development because the working
 * directory happened to be the repo.
 *
 * Everything here runs against the built .app through the same IPC surface the
 * UI uses, in a throwaway data directory that is deleted afterwards.
 *
 *   node scripts/smoke-packaged.mjs [path-to-app] [--keep]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const PORT = 9411;

const explicit = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null;
const keep = process.argv.includes('--keep');

const appPath = explicit ?? findApp();
if (!appPath) {
  console.error('No packaged app found. Run `pnpm package` first.');
  process.exit(1);
}

/** Locate the built bundle without assuming which architecture was produced. */
function findApp() {
  const releaseDir = resolve(root, 'release');
  if (!existsSync(releaseDir)) return null;
  for (const entry of readdirSync(releaseDir)) {
    const candidate = join(releaseDir, entry, 'JobOS.app', 'Contents', 'MacOS', 'JobOS');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

// Resolved through symlinks: on macOS the temp directory is /var/... which is
// really /private/var/..., and comparing the two forms would fail spuriously.
const userData = realpathSync(mkdtempSync(join(tmpdir(), 'jobos-smoke-')));
const results = [];
let failures = 0;

const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  if (!ok) failures++;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let child = null;
let ws = null;
let nextId = 1;
const pending = new Map();

async function launch() {
  child = spawn(appPath, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));

  let target = null;
  let lastProbeError = null;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.url.includes('index.html'));
    } catch (err) {
      // The debugger port is not up yet. Retried above; only the last failure
      // would be interesting, and the timeout below reports that.
      lastProbeError = err;
    }
  }
  if (!target) {
    throw new Error(
      `the app never opened a window (last probe: ${lastProbeError?.message ?? 'none'}).\n${log.slice(-2000)}`,
    );
  }

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  await send('Runtime.enable');
  await sleep(2000);
  return log;
}

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((res) => {
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  const details = res.result?.exceptionDetails;
  if (details) return { error: details.exception?.description ?? details.text ?? 'exception' };
  return { value: res.result?.result?.value };
}

async function quit() {
  if (child) {
    child.kill('SIGTERM');
    await sleep(1200);
    if (!child.killed) child.kill('SIGKILL');
  }
  ws = null;
  child = null;
  pending.clear();
}

try {
  console.warn(`app:       ${appPath}`);
  console.warn(`user data: ${userData}\n`);

  // --- First launch. Everything below depends on the native addon loading and
  // the migrations being found, so a failure here explains the rest.
  await launch();

  const boot = await evaluate(`
    (async () => {
      const info = await window.jobos.invoke('diagnostics:info');
      const settings = await window.jobos.invoke('settings:get');
      return {
        version: info.appVersion,
        electron: info.electronVersion,
        dbPath: info.databasePath,
        dbBytes: info.databaseSizeBytes,
        sources: info.configuredSourceCount,
        theme: settings.theme,
      };
    })()
  `);
  check('the app boots and answers IPC', Boolean(boot.value), boot.error ?? '');
  if (boot.value) {
    check(
      'SQLite opened (native addon matches the Electron ABI)',
      boot.value.dbBytes > 0,
      `${boot.value.dbBytes} bytes at ${boot.value.dbPath}`,
    );
    check(
      'the database lives in the user data directory, not the bundle',
      boot.value.dbPath.startsWith(userData),
      boot.value.dbPath,
    );
  }

  // A fresh data directory starts in onboarding, so the main interface is only
  // reachable once that is completed. Doing it here also exercises the
  // first-launch path a real user hits.
  const onboarded = await evaluate(`
    (async () => {
      const status = await window.jobos.invoke('onboarding:status');
      if (!status.complete) {
        await window.jobos.invoke('onboarding:loadStarterRegistry');
        await window.jobos.invoke('onboarding:complete');
      }
      return (await window.jobos.invoke('onboarding:status')).complete;
    })()
  `);
  check('first-launch onboarding completes', onboarded.value === true, String(onboarded.error ?? ''));

  // --- Migrations shipped in Resources rather than only in the repo.
  const schema = await evaluate(`
    (async () => {
      const info = await window.jobos.invoke('diagnostics:info');
      const sources = await window.jobos.invoke('sources:list');
      const employers = await window.jobos.invoke('employers:list');
      return { tables: info.jobCount !== undefined, sources: sources.length, employers: employers.length };
    })()
  `);
  check('migrations ran against the packaged schema', Boolean(schema.value), schema.error ?? '');

  // --- The starter registry, which exercises bundled workspace code.
  const seeded = await evaluate(`
    (async () => {
      const before = (await window.jobos.invoke('sources:list')).length;
      if (before === 0) await window.jobos.invoke('onboarding:loadStarterRegistry');
      const after = await window.jobos.invoke('sources:list');
      return { count: after.length, kinds: [...new Set(after.map(s => s.sourceKind))].sort() };
    })()
  `);
  check(
    'the bundled starter registry loads',
    (seeded.value?.count ?? 0) > 50,
    `${seeded.value?.count ?? 0} sources · ${(seeded.value?.kinds ?? []).join(', ')}`,
  );

  // --- PDF import, which reads a file from disk through the packaged bundle.
  const resumePath = process.env.JOBOS_SMOKE_RESUME;
  if (resumePath && existsSync(resumePath)) {
    const imported = await evaluate(`
      (async () => {
        const r = await window.jobos.invoke('resume:import', {
          path: ${JSON.stringify(resumePath)},
          variant: 'software_engineering',
        });
        return { skills: r.dossier.skills.length, roles: r.dossier.experiences.length };
      })()
    `);
    check(
      'a PDF resume imports inside the packaged app',
      (imported.value?.skills ?? 0) > 0,
      imported.error ?? `${imported.value?.skills} skills, ${imported.value?.roles} roles`,
    );
  } else {
    check(
      'PDF import (skipped)',
      true,
      'set JOBOS_SMOKE_RESUME=/path/to/resume.pdf to exercise it',
    );
  }

  // --- Write something, then prove it survives a restart. This is the check
  // that catches a database opened somewhere ephemeral.
  const wrote = await evaluate(`
    (async () => {
      await window.jobos.invoke('settings:update', { requestsPerMinute: 17 });
      await window.jobos.invoke('savedAnswers:save', {
        questionText: 'Smoke test marker',
        answer: 'persisted',
      });
      return (await window.jobos.invoke('settings:get')).requestsPerMinute;
    })()
  `);
  check('settings and rows write', wrote.value === 17, String(wrote.value ?? wrote.error));

  await quit();
  await sleep(800);
  await launch();

  const persisted = await evaluate(`
    (async () => {
      const settings = await window.jobos.invoke('settings:get');
      const answers = await window.jobos.invoke('savedAnswers:list');
      const sources = await window.jobos.invoke('sources:list');
      return {
        requestsPerMinute: settings.requestsPerMinute,
        marker: answers.some(a => a.questionText === 'Smoke test marker'),
        sources: sources.length,
      };
    })()
  `);
  check(
    'data survives a restart',
    persisted.value?.requestsPerMinute === 17 && persisted.value?.marker === true,
    JSON.stringify(persisted.value ?? persisted.error),
  );

  // --- Re-running migrations on an existing database must be a no-op, which is
  // what an upgrade does on every launch after the first.
  check(
    'reopening an existing database does not lose the registry',
    (persisted.value?.sources ?? 0) > 50,
    `${persisted.value?.sources} sources still present`,
  );

  // --- The renderer actually rendered, rather than showing a blank window.
  // Reloaded first because the window still holds the state it booted with.
  await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(3500);

  const rendered = await evaluate(`
    (() => {
      const text = document.body.innerText;
      return {
        chars: text.length,
        hasNav: /Today/.test(text) && /Sources/.test(text),
        broken: /Cannot read|is not a function|Something went wrong/.test(text),
      };
    })()
  `);
  check(
    'the interface renders',
    Boolean(rendered.value?.hasNav) && !rendered.value?.broken,
    `${rendered.value?.chars ?? 0} characters of UI text`,
  );

  // --- Resources really are inside the bundle.
  const bundleResources = resolve(appPath, '../../Resources');
  check(
    'migrations ship inside the app bundle',
    existsSync(join(bundleResources, 'migrations', '0000_initial_schema.sql')),
    join(bundleResources, 'migrations'),
  );
  const electronBinary = join(bundleResources, 'native', 'electron', 'better_sqlite3.node');
  check(
    'the Electron-ABI SQLite binary ships inside the bundle',
    existsSync(electronBinary),
    existsSync(electronBinary) ? `${statSync(electronBinary).size} bytes` : 'missing',
  );
} catch (err) {
  check('smoke test completed', false, err.message);
} finally {
  await quit();
  if (!keep) rmSync(userData, { recursive: true, force: true });

  console.warn('');
  for (const { name, ok, detail } of results) {
    console.warn(`  ${ok ? '✓' : '✗'} ${name}${detail ? `  — ${detail}` : ''}`);
  }
  console.warn('');
  console.warn(failures === 0 ? 'PACKAGED SMOKE TEST PASSED' : `${failures} CHECK(S) FAILED`);
  if (keep) console.warn(`kept user data at ${userData}`);
  process.exit(failures === 0 ? 0 : 1);
}
