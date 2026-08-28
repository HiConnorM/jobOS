import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { sql } from 'drizzle-orm';
import * as schema from './schema.js';

/**
 * `resourcesPath` exists only under Electron. Declaring it here keeps the
 * packaged-app lookup type-safe without pulling an Electron dependency into
 * the database package, which also runs under plain Node in tests.
 */
const runtimeResourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;

export type JobOsDatabase = BetterSQLite3Database<typeof schema> & {
  $client: Database.Database;
};

/**
 * Locate the compiled better-sqlite3 binary for the current runtime.
 *
 * Node and Electron link against different ABIs, so `scripts/build-native.mjs`
 * produces one binary for each under ./native. Returning undefined falls back
 * to better-sqlite3's own resolution, which is what happens in plain `pnpm
 * test` runs where node_modules already holds the Node build.
 */
function resolveNativeBinding(explicit?: string): string | undefined {
  if (explicit && existsSync(explicit)) return explicit;

  const isElectron = Boolean((process.versions as Record<string, string | undefined>).electron);
  const runtime = isElectron ? 'electron' : 'node';

  const roots = [
    process.env.JOBOS_NATIVE_DIR,
    // Packaged app: binaries ship alongside the app resources.
    runtimeResourcesPath ? join(runtimeResourcesPath, 'native') : undefined,
    // Development: repo-root ./native.
    resolve(process.cwd(), 'native'),
    resolve(process.cwd(), '../../native'),
  ].filter((v): v is string => typeof v === 'string');

  for (const root of roots) {
    const candidate = join(root, runtime, 'better_sqlite3.node');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export interface OpenDatabaseOptions {
  /** File path, or ':memory:' for tests. */
  path: string;
  /** Override the native binding path. Mainly for tests and packaging. */
  nativeBinding?: string;
  /** Directory holding numbered .sql migrations. */
  migrationsDir?: string;
  readonly?: boolean;
}

export interface OpenedDatabase {
  db: JobOsDatabase;
  raw: Database.Database;
  close: () => void;
  path: string;
}

export function openDatabase(options: OpenDatabaseOptions): OpenedDatabase {
  const { path } = options;
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }

  const nativeBinding = resolveNativeBinding(options.nativeBinding);
  const raw = new Database(path, {
    readonly: options.readonly ?? false,
    ...(nativeBinding ? { nativeBinding } : {}),
  });

  // WAL keeps reads fast while a scan writes, which matters because the UI
  // queries the same file the scanner is filling. NORMAL synchronous is the
  // right durability trade for a local cache that can always be re-scanned.
  if (!options.readonly) {
    raw.pragma('journal_mode = WAL');
    raw.pragma('synchronous = NORMAL');
  }
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');

  const db = drizzle(raw, { schema }) as JobOsDatabase;

  if (!options.readonly) {
    runMigrations(raw, options.migrationsDir ?? defaultMigrationsDir());
  }

  return {
    db,
    raw,
    path,
    close: () => raw.close(),
  };
}

function defaultMigrationsDir(): string {
  const candidates = [
    process.env.JOBOS_MIGRATIONS_DIR,
    runtimeResourcesPath ? join(runtimeResourcesPath, 'migrations') : undefined,
    resolve(import.meta.dirname ?? process.cwd(), '../migrations'),
    resolve(process.cwd(), 'packages/database/migrations'),
    resolve(process.cwd(), '../../packages/database/migrations'),
  ].filter((v): v is string => typeof v === 'string');

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Could not locate migrations directory. Looked in:\n${candidates.map((c) => `  ${c}`).join('\n')}`,
  );
}

/**
 * Apply pending migrations inside a transaction, tracked by filename.
 *
 * Drizzle's own migrator is not used here so the app controls exactly when and
 * how migrations run, and so a partially-applied migration can never be
 * recorded as complete.
 */
export function runMigrations(raw: Database.Database, migrationsDir: string): string[] {
  raw.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  const applied = new Set(
    raw
      .prepare('SELECT name FROM schema_migrations')
      .all()
      .map((row) => (row as { name: string }).name),
  );

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];
  const pending = files.filter((file) => !applied.has(file));
  if (pending.length === 0) return newlyApplied;

  // SQLite's documented procedure for schema changes: foreign keys off outside
  // the transaction, integrity checked inside it, then restored.
  //
  // This is not optional. With foreign keys ON, dropping a parent table runs an
  // implicit delete that cascades — `DROP TABLE companies` would silently take
  // every job, application, and match with it. A migration must be able to
  // replace a table without destroying its children.
  const foreignKeysWereOn = raw.pragma('foreign_keys', { simple: true }) === 1;
  if (foreignKeysWereOn) raw.pragma('foreign_keys = OFF');

  try {
    for (const file of pending) {
      const sqlText = readFileSync(join(migrationsDir, file), 'utf8');
      // drizzle-kit separates statements with this marker.
      const statements = sqlText
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter(Boolean);

      const apply = raw.transaction(() => {
        for (const statement of statements) {
          raw.exec(statement);
        }

        // Refuse to record a migration that left dangling references behind.
        const violations = raw.pragma('foreign_key_check') as unknown[];
        if (violations.length > 0) {
          throw new Error(
            `Migration ${file} left ${violations.length} foreign-key violation(s); rolled back.`,
          );
        }

        raw.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(file);
      });
      apply();
      newlyApplied.push(file);
    }
  } finally {
    if (foreignKeysWereOn) raw.pragma('foreign_keys = ON');
  }

  return newlyApplied;
}

/** Reclaim space and refresh query-planner statistics. */
export function optimizeDatabase(raw: Database.Database): void {
  raw.pragma('optimize');
  raw.exec('ANALYZE');
}

export function databaseSizeBytes(db: JobOsDatabase): number {
  const row = db.get<{ size: number }>(
    sql`SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()`,
  );
  return row?.size ?? 0;
}

export { schema };
