-- Daily digest and posting-freshness tracking.
--
-- `digested_at` records when a job was last put in front of the user in the
-- daily queue. It is deliberately a timestamp rather than a boolean so a job
-- can be re-surfaced later (after a rescore, say) without losing the fact that
-- it was already shown once.
--
-- The repost columns support freshness scoring. An employer that reposts the
-- same role every few weeks is publishing an evergreen or unfilled listing, and
-- a "posted 2 days ago" date on the seventh repost is misleading. JobOS already
-- fingerprints descriptions, so the count of prior observations and the date it
-- was genuinely first seen are cheap to keep and worth far more than the
-- publisher's own claimed date.

ALTER TABLE jobs ADD COLUMN digested_at TEXT;

-- How many times this employer has published a near-identical description.
-- 0 means this is the only observation.
ALTER TABLE jobs ADD COLUMN repost_count INTEGER NOT NULL DEFAULT 0;

-- When the earliest matching posting from this employer was first seen. Differs
-- from first_seen_at when an earlier, since-closed posting was the same role.
ALTER TABLE jobs ADD COLUMN original_first_seen_at TEXT;

CREATE INDEX idx_jobs_digested ON jobs (digested_at);
CREATE INDEX idx_jobs_repost ON jobs (repost_count);
