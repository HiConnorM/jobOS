#!/usr/bin/env node
/**
 * JobOS native-module builder.
 *
 * better-sqlite3 is a native addon, so a single compiled binary cannot serve
 * both plain Node (vitest, CLI scripts) and Electron (the desktop app) — they
 * link against different V8/Node ABIs. This script produces BOTH and stores
 * them under ./native/, letting the runtime loader in @jobos/database pick the
 * correct one. The copy inside node_modules is left as the Node build so that
 * `pnpm test` keeps working with no extra steps.
 *
 * Every stage is verified by actually loading the binary in its target runtime;
 * a rebuild that silently no-ops is treated as a hard failure.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const built = join(root, 'node_modules/better-sqlite3/build/Release/better_sqlite3.node');
const nativeDir = join(root, 'native');
const nodeBin = join(nativeDir, 'node', 'better_sqlite3.node');
const electronBin = join(nativeDir, 'electron', 'better_sqlite3.node');

const log = (m) => console.warn(m);
const die = (m) => {
  console.error(`\n✗ ${m}`);
  process.exit(1);
};

if (!existsSync(built)) die('better-sqlite3 is not built. Run `pnpm install` first.');

const electronVersion = JSON.parse(
  readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8'),
).version;

function stage(dest) {
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(built, dest);
}

/** Smoke-test a binary by opening an in-memory DB inside the given runtime. */
const PROBE = `
const Database = require(process.env.JOBOS_BS3_ENTRY);
const db = new Database(':memory:', { nativeBinding: process.env.JOBOS_BS3_BINDING });
db.exec('create table probe(id integer primary key, v text)');
db.prepare('insert into probe(v) values (?)').run('ok');
const row = db.prepare('select v from probe').get();
if (row.v !== 'ok') { throw new Error('probe query returned unexpected value'); }
console.log('PROBE_OK ' + db.prepare('select sqlite_version() v').get().v);
`;

function probe(runtime, binding) {
  const file = join(tmpdir(), `jobos-native-probe-${process.pid}.cjs`);
  writeFileSync(file, PROBE);
  const env = {
    ...process.env,
    JOBOS_BS3_ENTRY: join(root, 'node_modules/better-sqlite3/lib/index.js'),
    JOBOS_BS3_BINDING: binding,
    ELECTRON_RUN_AS_NODE: '1',
  };
  try {
    const exe = runtime === 'electron' ? join(root, 'node_modules/.bin/electron') : process.execPath;
    const out = execFileSync(exe, [file], { cwd: root, env, encoding: 'utf8' });
    if (!out.includes('PROBE_OK')) die(`${runtime} probe produced no success marker`);
    return out.trim().split('PROBE_OK ')[1];
  } catch (err) {
    die(`${runtime} could not load ${binding}\n${err.stderr || err.message}`);
  } finally {
    rmSync(file, { force: true });
  }
}

log(`→ rebuilding better-sqlite3 against Node ${process.versions.node}`);
// node_modules may currently hold an Electron-ABI binary from a previous run,
// so always rebuild for Node before staging rather than trusting what is there.
execFileSync('npm', ['rebuild', 'better-sqlite3', '--foreground-scripts'], {
  cwd: join(root, 'node_modules/better-sqlite3'),
  stdio: 'inherit',
});

log('→ staging Node-ABI binary');
stage(nodeBin);
const nodeSqlite = probe('node', nodeBin);
log(`  verified under Node ${process.versions.node} (SQLite ${nodeSqlite})`);

log(`→ rebuilding better-sqlite3 against Electron ${electronVersion}`);
// The rebuild must run from apps/desktop: better-sqlite3 is a direct dependency
// there, and @electron/rebuild only walks direct dependencies of --module-dir.
// Pointing it at the repo root finds nothing and exits successfully, so the
// module directory matters for correctness, not just speed.
execFileSync(
  join(root, 'node_modules/.bin/electron-rebuild'),
  ['-v', electronVersion, '-m', join(root, 'apps/desktop'), '-o', 'better-sqlite3', '-f', '--build-from-source'],
  { cwd: root, stdio: 'inherit' },
);

log('→ staging Electron-ABI binary');
stage(electronBin);
const electronSqlite = probe('electron', electronBin);
log(`  verified under Electron ${electronVersion} (SQLite ${electronSqlite})`);

if (readFileSync(nodeBin).equals(readFileSync(electronBin))) {
  die('Electron and Node binaries are byte-identical — the rebuild did not run.');
}

log('→ restoring Node-ABI binary into node_modules (keeps `pnpm test` working)');
cpSync(nodeBin, built);
probe('node', built);

log('\n✓ native binaries ready and verified in both runtimes:');
log(`    native/node/better_sqlite3.node      (Node ${process.versions.node})`);
log(`    native/electron/better_sqlite3.node  (Electron ${electronVersion})`);
