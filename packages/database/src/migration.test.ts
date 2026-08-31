import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { runMigrations } from './client.js';

/**
 * Migration safety.
 *
 * A JobOS install holds months of application history that cannot be
 * re-fetched. These tests build a database at the *previous* schema version,
 * populate it the way a real install would be populated, then migrate and
 * assert nothing was lost — because "the migration ran without error" is not
 * the same as "the data survived".
 */

const MIGRATIONS = new URL('../migrations', import.meta.url).pathname;

function applyOnly(db: Database.Database, file: string): void {
  const sql = readFileSync(`${MIGRATIONS}/${file}`, 'utf8');
  for (const statement of sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)) {
    db.exec(statement);
  }
}

/** A database at v0 with the data a real install would have. */
function seedV0(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  applyOnly(db, '0000_initial_schema.sql');

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    INSERT INTO schema_migrations (name) VALUES ('0000_initial_schema.sql');
  `);

  db.prepare(
    `
    INSERT INTO companies (id, name, provider, identifier, markets, industry, career_page_url,
                           enabled, last_scan_at, last_success_at, last_job_count, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
  `,
  ).run(
    1,
    'Acme, Inc.',
    'ashby',
    'acme',
    '["Remote"]',
    'Fintech',
    'https://acme.com/careers',
    '2026-08-01T00:00:00.000Z',
    '2026-08-01T00:00:00.000Z',
    12,
    'a note',
    '2026-07-01T00:00:00.000Z',
  );
  db.prepare(
    `
    INSERT INTO companies (id, name, provider, identifier, markets, enabled, created_at)
    VALUES (?, ?, ?, ?, '[]', 0, ?)
  `,
  ).run(2, 'Beta LLC', 'lever', 'beta', '2026-07-02T00:00:00.000Z');

  const insertJob = db.prepare(`
    INSERT INTO jobs (id, provider, external_id, company_id, company_name, title, normalized_title,
                      description_text, locations, metro_ids, remote_type, employment_type,
                      posted_at, first_seen_at, last_seen_at, apply_url, source_url,
                      content_hash, dedupe_key, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]', 'remote', 'full_time', ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  insertJob.run(
    10,
    'ashby',
    'ext-a',
    1,
    'Acme, Inc.',
    'Backend Engineer',
    'backend engineer',
    'Build APIs.',
    '2026-08-01T00:00:00.000Z',
    '2026-08-01T00:00:00.000Z',
    '2026-08-05T00:00:00.000Z',
    'https://jobs.ashbyhq.com/acme/a/application',
    'https://jobs.ashbyhq.com/acme/a',
    'hash-a',
    'key-a',
  );
  insertJob.run(
    11,
    'lever',
    'ext-b',
    2,
    'Beta LLC',
    'Platform Engineer',
    'platform engineer',
    'Run the platform.',
    '2026-08-02T00:00:00.000Z',
    '2026-08-02T00:00:00.000Z',
    '2026-08-05T00:00:00.000Z',
    'https://jobs.lever.co/beta/b/apply',
    'https://jobs.lever.co/beta/b',
    'hash-b',
    'key-b',
  );

  // A duplicate occurrence, as the old model recorded them.
  db.prepare(
    `
    INSERT INTO job_sources (job_id, provider, external_id, company_id, company_name,
                             source_url, apply_url, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(
    10,
    'greenhouse',
    'gh-1',
    1,
    'Acme, Inc.',
    'https://boards.greenhouse.io/acme/1',
    'https://boards.greenhouse.io/acme/1',
    '2026-08-03T00:00:00.000Z',
    '2026-08-05T00:00:00.000Z',
  );

  // Application history — the data that genuinely cannot be re-fetched.
  db.prepare(
    `INSERT INTO applications (id, job_id, status, applied_at, notes, last_status_change_at, created_at, updated_at)
              VALUES (1, 10, 'applied', ?, 'Spoke to the hiring manager', ?, ?, ?)`,
  ).run(
    '2026-08-04T00:00:00.000Z',
    '2026-08-04T00:00:00.000Z',
    '2026-08-04T00:00:00.000Z',
    '2026-08-04T00:00:00.000Z',
  );
  db.prepare(
    `INSERT INTO application_events (application_id, from_status, to_status, occurred_at)
              VALUES (1, 'saved', 'applied', ?)`,
  ).run('2026-08-04T00:00:00.000Z');
  db.prepare(
    `INSERT INTO job_matches (job_id, score, base_score, tier, recommended_resume_variant)
              VALUES (10, 88, 88, 'excellent', 'software_engineering')`,
  ).run();

  return db;
}

describe('0001_source_provenance', () => {
  it('applies cleanly to a populated v0 database', () => {
    const db = seedV0();
    const applied = runMigrations(db, MIGRATIONS);
    // Every migration after v0 must apply to a populated v0 database, so this
    // list grows rather than being pinned to one file.
    expect(applied[0]).toBe('0001_source_provenance.sql');
    expect(applied).toEqual([...applied].sort());
    db.close();
  });

  it('preserves every company as an employer and a source', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);

    const employers = db.prepare('SELECT * FROM employers ORDER BY id').all() as Record<
      string,
      unknown
    >[];
    expect(employers).toHaveLength(2);
    expect(employers[0]!.display_name).toBe('Acme, Inc.');
    expect(employers[0]!.industry).toBe('Fintech');
    expect(employers[0]!.career_page_url).toBe('https://acme.com/careers');
    // The legal suffix is stripped so "Acme, Inc." and "Acme" match later.
    expect(String(employers[0]!.normalized_name)).toBe('acme');

    const sources = db.prepare('SELECT * FROM source_configs ORDER BY id').all() as Record<
      string,
      unknown
    >[];
    expect(sources).toHaveLength(2);
    expect(sources[0]!.provider).toBe('ashby');
    expect(sources[0]!.identifier).toBe('acme');
    expect(sources[0]!.source_kind).toBe('employer_ats');
    expect(sources[0]!.priority).toBe(100);
    expect(sources[0]!.employer_id).toBe(employers[0]!.id);
    // Scan bookkeeping carries over so nothing looks unscanned after upgrade.
    expect(sources[0]!.last_success_at).toBe('2026-08-01T00:00:00.000Z');
    expect(sources[0]!.last_job_count).toBe(12);
    // Disabled sources stay disabled.
    expect(sources[1]!.enabled).toBe(0);

    db.close();
  });

  it('keeps every job pointed at the right employer', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);

    const jobs = db
      .prepare(
        `
      SELECT j.id, j.title, j.employer_id, j.employer_name, e.display_name
      FROM jobs j JOIN employers e ON e.id = j.employer_id ORDER BY j.id
    `,
      )
      .all() as Record<string, unknown>[];

    expect(jobs).toHaveLength(2);
    expect(jobs[0]!.employer_name).toBe('Acme, Inc.');
    expect(jobs[0]!.display_name).toBe('Acme, Inc.');
    expect(jobs[1]!.display_name).toBe('Beta LLC');
    db.close();
  });

  it('marks migrated jobs as canonical employer postings', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);

    const job = db.prepare('SELECT * FROM jobs WHERE id = 10').get() as Record<string, unknown>;
    // Everything in a v0 install came from an employer ATS, the highest priority.
    expect(job.canonical_priority).toBe(100);
    expect(job.canonical_source_id).toBe(1);
    expect(job.discovered_via_source_id).toBe(1);
    expect(job.opportunity_class).toBe('employment');
    db.close();
  });

  it('records the canonical occurrence alongside the pre-existing duplicate', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);

    const occurrences = db
      .prepare('SELECT * FROM job_source_occurrences WHERE job_id = 10 ORDER BY provider')
      .all() as Record<string, unknown>[];

    expect(occurrences).toHaveLength(2);

    const ashby = occurrences.find((o) => o.provider === 'ashby')!;
    expect(ashby.is_canonical).toBe(1);
    expect(ashby.priority).toBe(100);
    expect(ashby.title_at_source).toBe('Backend Engineer');
    expect(ashby.employer_name_at_source).toBe('Acme, Inc.');

    // The duplicate recorded under the old model survives untouched.
    const greenhouse = occurrences.find((o) => o.provider === 'greenhouse')!;
    expect(greenhouse.is_canonical).toBe(0);
    expect(greenhouse.source_url).toBe('https://boards.greenhouse.io/acme/1');
    expect(greenhouse.first_seen_at).toBe('2026-08-03T00:00:00.000Z');

    db.close();
  });

  it('does not touch application history', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);

    const application = db.prepare('SELECT * FROM applications WHERE id = 1').get() as Record<
      string,
      unknown
    >;
    expect(application.status).toBe('applied');
    expect(application.applied_at).toBe('2026-08-04T00:00:00.000Z');
    expect(application.notes).toBe('Spoke to the hiring manager');

    const events = db.prepare('SELECT * FROM application_events').all();
    expect(events).toHaveLength(1);

    const match = db.prepare('SELECT * FROM job_matches WHERE job_id = 10').get() as Record<
      string,
      unknown
    >;
    expect(match.score).toBe(88);

    db.close();
  });

  it('drops the conflated companies table only after copying it', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(tables).not.toContain('companies');
    expect(tables).toContain('employers');
    expect(tables).toContain('source_configs');
    expect(tables).toContain('job_source_occurrences');

    // Row counts prove the copy happened before the drop.
    const employerCount = db.prepare('SELECT COUNT(*) AS n FROM employers').get() as { n: number };
    expect(employerCount.n).toBe(2);
    db.close();
  });

  it('leaves autoincrement sequences past the backfilled ids', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);

    // A fresh insert must not collide with a backfilled id.
    const id = db
      .prepare(
        "INSERT INTO employers (normalized_name, display_name) VALUES ('gamma', 'Gamma') RETURNING id",
      )
      .get() as { id: number };
    expect(id.id).toBeGreaterThan(2);
    db.close();
  });

  it('is idempotent — a second run applies nothing', () => {
    const db = seedV0();
    runMigrations(db, MIGRATIONS);
    expect(runMigrations(db, MIGRATIONS)).toEqual([]);
    db.close();
  });

  it('applies to an empty v0 database without error', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const applied = runMigrations(db, MIGRATIONS);
    expect(applied).toContain('0001_source_provenance.sql');
    expect(db.prepare('SELECT COUNT(*) AS n FROM employers').get()).toEqual({ n: 0 });
    db.close();
  });
});
