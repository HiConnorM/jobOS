-- Separate employer identity from source provenance.
--
-- The `companies` table previously served as both "who is hiring" and "what we
-- scan". That works for an Ashby board, which belongs to one employer, but not
-- for Remote OK, which carries jobs from hundreds. This migration splits the
-- two and records every source occurrence of a job rather than only duplicates.
--
-- Existing data is preserved. Employer and source ids are backfilled from the
-- original company ids, so `jobs.company_id` and `job_sources.company_id`
-- remain valid without rewriting a single foreign key.

CREATE TABLE employers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  normalized_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  domain TEXT,
  career_page_url TEXT,
  industry TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_employers_normalized ON employers (normalized_name);
--> statement-breakpoint
CREATE INDEX idx_employers_domain ON employers (domain);
--> statement-breakpoint

CREATE TABLE source_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  source_kind TEXT NOT NULL DEFAULT 'employer_ats',
  identifier TEXT NOT NULL,
  employer_id INTEGER REFERENCES employers (id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 70,
  scan_interval TEXT,
  min_scan_interval_minutes INTEGER,
  attribution_text TEXT,
  attribution_url TEXT,
  markets TEXT NOT NULL DEFAULT '[]',
  config TEXT NOT NULL DEFAULT '{}',
  requires_api_key INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  last_scan_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  last_job_count INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX idx_source_configs_source ON source_configs (provider, identifier);
--> statement-breakpoint
CREATE INDEX idx_source_configs_enabled ON source_configs (enabled);
--> statement-breakpoint
CREATE INDEX idx_source_configs_kind ON source_configs (source_kind);
--> statement-breakpoint
CREATE INDEX idx_source_configs_employer ON source_configs (employer_id);
--> statement-breakpoint

-- Backfill employers, reusing company ids so existing job rows stay valid.
-- normalized_name mirrors normalizeEmployerName(): lowercased, legal suffixes
-- and punctuation removed, whitespace collapsed. SQLite has no regex, so the
-- common suffixes are stripped explicitly; the application re-normalises on
-- write, so any residue is corrected on the next save.
INSERT INTO employers (id, normalized_name, display_name, career_page_url, industry, notes, created_at)
SELECT
  c.id,
  TRIM(
    REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
      LOWER(c.name),
      ', inc.', ''), ', inc', ''), ' inc.', ''), ' inc', ''),
      ' llc', ''), ' ltd', ''), ' corp', ''), ',', '')
  ),
  c.name,
  c.career_page_url,
  c.industry,
  c.notes,
  c.created_at
FROM companies c;
--> statement-breakpoint

-- Backfill source configs, one per existing company board.
INSERT INTO source_configs (
  id, name, provider, source_kind, identifier, employer_id, enabled, priority,
  markets, notes, last_scan_at, last_success_at, last_error, last_job_count, created_at
)
SELECT
  c.id, c.name, c.provider, 'employer_ats', c.identifier, c.id, c.enabled, 100,
  c.markets, c.notes, c.last_scan_at, c.last_success_at, c.last_error, c.last_job_count, c.created_at
FROM companies c;
--> statement-breakpoint

-- Keep the autoincrement sequences past the backfilled ids.
UPDATE sqlite_sequence SET seq = (SELECT COALESCE(MAX(id), 0) FROM employers) WHERE name = 'employers';
--> statement-breakpoint
INSERT INTO sqlite_sequence (name, seq)
SELECT 'employers', (SELECT COALESCE(MAX(id), 0) FROM employers)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'employers');
--> statement-breakpoint
UPDATE sqlite_sequence SET seq = (SELECT COALESCE(MAX(id), 0) FROM source_configs) WHERE name = 'source_configs';
--> statement-breakpoint
INSERT INTO sqlite_sequence (name, seq)
SELECT 'source_configs', (SELECT COALESCE(MAX(id), 0) FROM source_configs)
WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'source_configs');
--> statement-breakpoint

-- Rebuild `jobs` so its foreign key points at `employers`.
--
-- ALTER TABLE ... RENAME COLUMN would leave the constraint pointing at
-- `companies`, and dropping that table would then cascade-delete every job.
-- SQLite's supported answer is to recreate the table, which also lets the new
-- provenance columns be added with the constraints they should have had.
CREATE TABLE jobs_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  employer_id INTEGER NOT NULL REFERENCES employers (id) ON DELETE CASCADE,
  employer_name TEXT NOT NULL,
  employer_domain TEXT,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  description_html TEXT,
  description_text TEXT NOT NULL DEFAULT '',
  location_raw TEXT,
  locations TEXT NOT NULL DEFAULT '[]',
  metro_ids TEXT NOT NULL DEFAULT '[]',
  remote_type TEXT NOT NULL DEFAULT 'unknown',
  employment_type TEXT NOT NULL DEFAULT 'unknown',
  department TEXT,
  team TEXT,
  salary_min INTEGER,
  salary_max INTEGER,
  salary_currency TEXT,
  salary_period TEXT,
  salary_annual_min INTEGER,
  salary_annual_max INTEGER,
  salary_raw TEXT,
  salary_source TEXT,
  posted_at TEXT,
  first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  apply_url TEXT NOT NULL,
  source_url TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  raw_payload TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  closed_at TEXT,
  is_hidden INTEGER NOT NULL DEFAULT 0,
  canonical_source_id INTEGER,
  canonical_priority INTEGER NOT NULL DEFAULT 70,
  discovered_via_source_id INTEGER,
  opportunity_class TEXT NOT NULL DEFAULT 'employment',
  tags TEXT NOT NULL DEFAULT '[]'
);
--> statement-breakpoint

-- Everything in a v0 install came from an employer ATS, the top priority.
INSERT INTO jobs_new (
  id, provider, external_id, employer_id, employer_name, title, normalized_title,
  description_html, description_text, location_raw, locations, metro_ids, remote_type,
  employment_type, department, team, salary_min, salary_max, salary_currency, salary_period,
  salary_annual_min, salary_annual_max, salary_raw, salary_source, posted_at, first_seen_at,
  last_seen_at, apply_url, source_url, content_hash, dedupe_key, raw_payload, is_active,
  closed_at, is_hidden, canonical_source_id, canonical_priority, discovered_via_source_id
)
SELECT
  id, provider, external_id, company_id, company_name, title, normalized_title,
  description_html, description_text, location_raw, locations, metro_ids, remote_type,
  employment_type, department, team, salary_min, salary_max, salary_currency, salary_period,
  salary_annual_min, salary_annual_max, salary_raw, salary_source, posted_at, first_seen_at,
  last_seen_at, apply_url, source_url, content_hash, dedupe_key, raw_payload, is_active,
  closed_at, is_hidden, company_id, 100, company_id
FROM jobs;
--> statement-breakpoint

DROP TABLE jobs;
--> statement-breakpoint
ALTER TABLE jobs_new RENAME TO jobs;
--> statement-breakpoint

CREATE UNIQUE INDEX idx_jobs_source ON jobs (provider, external_id);
--> statement-breakpoint
CREATE INDEX idx_jobs_dedupe ON jobs (dedupe_key);
--> statement-breakpoint
CREATE INDEX idx_jobs_content_hash ON jobs (content_hash);
--> statement-breakpoint
CREATE INDEX idx_jobs_active ON jobs (is_active);
--> statement-breakpoint
CREATE INDEX idx_jobs_posted ON jobs (posted_at);
--> statement-breakpoint
CREATE INDEX idx_jobs_first_seen ON jobs (first_seen_at);
--> statement-breakpoint
CREATE INDEX idx_jobs_active_first_seen ON jobs (is_active, first_seen_at);
--> statement-breakpoint
CREATE INDEX idx_jobs_salary ON jobs (salary_annual_max);
--> statement-breakpoint
CREATE INDEX idx_jobs_remote ON jobs (remote_type);
--> statement-breakpoint
CREATE INDEX idx_jobs_employer ON jobs (employer_id);
--> statement-breakpoint
CREATE INDEX idx_jobs_canonical_source ON jobs (canonical_source_id);
--> statement-breakpoint
CREATE INDEX idx_jobs_opportunity_class ON jobs (opportunity_class);
--> statement-breakpoint

-- Rebuild the occurrence table for the same reason: its company_id referenced
-- `companies`, and it now points at source_configs.
CREATE TABLE job_source_occurrences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  source_config_id INTEGER REFERENCES source_configs (id) ON DELETE CASCADE,
  employer_name_at_source TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  apply_url TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 70,
  is_canonical INTEGER NOT NULL DEFAULT 0,
  title_at_source TEXT,
  first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
--> statement-breakpoint

-- Carry over the duplicate occurrences the old model recorded.
INSERT INTO job_source_occurrences (
  job_id, provider, external_id, source_config_id, employer_name_at_source,
  source_url, apply_url, priority, is_canonical, first_seen_at, last_seen_at
)
SELECT job_id, provider, external_id, company_id, company_name,
       source_url, apply_url, 70, 0, first_seen_at, last_seen_at
FROM job_sources;
--> statement-breakpoint

DROP TABLE job_sources;
--> statement-breakpoint

-- Record each job's own source as its canonical occurrence.
INSERT INTO job_source_occurrences (
  job_id, provider, external_id, source_config_id, employer_name_at_source,
  source_url, apply_url, priority, is_canonical, title_at_source, first_seen_at, last_seen_at
)
SELECT
  j.id, j.provider, j.external_id, j.employer_id, j.employer_name,
  j.source_url, j.apply_url, 100, 1, j.title, j.first_seen_at, j.last_seen_at
FROM jobs j
WHERE NOT EXISTS (
  SELECT 1 FROM job_source_occurrences o
  WHERE o.provider = j.provider AND o.external_id = j.external_id
);
--> statement-breakpoint

CREATE UNIQUE INDEX idx_job_sources_source ON job_source_occurrences (provider, external_id);
--> statement-breakpoint
CREATE INDEX idx_job_sources_job ON job_source_occurrences (job_id);
--> statement-breakpoint
CREATE INDEX idx_job_source_occurrences_config ON job_source_occurrences (source_config_id);
--> statement-breakpoint
CREATE INDEX idx_job_source_occurrences_canonical ON job_source_occurrences (is_canonical);
--> statement-breakpoint

ALTER TABLE scan_runs ADD COLUMN jobs_promoted INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint

DROP TABLE companies;
