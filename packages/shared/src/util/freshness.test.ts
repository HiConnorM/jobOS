import { describe, expect, it } from 'vitest';
import { assessFreshness, repostCadence } from './freshness.js';
import { descriptionSimilarity } from './similarity.js';
import type { PriorPosting } from '../types/freshness.js';

/**
 * Freshness assessment.
 *
 * The property under test throughout: JobOS reports what it observed and lets
 * the reader judge. It must not hide a repost, and it must not condemn one
 * either — employers repost for legitimate reasons, and a filter dressed up as
 * a signal would quietly remove real jobs.
 */

const NOW = new Date('2026-08-31T00:00:00.000Z');
const iso = (day: string) => `${day}T00:00:00.000Z`;

const prior = (firstSeen: string, similarity = 0.95, closed?: string): PriorPosting => ({
  jobId: 1,
  firstSeenAt: iso(firstSeen),
  lastSeenAt: iso(firstSeen),
  closedAt: closed ? iso(closed) : null,
  similarity,
});

describe('descriptionSimilarity', () => {
  it('scores an identical description as 1', () => {
    const text = 'Build distributed systems in TypeScript with PostgreSQL and Redis every day.';
    expect(descriptionSimilarity(text, text)).toBe(1);
  });

  it('scores unrelated text near zero', () => {
    expect(
      descriptionSimilarity(
        'Build distributed backend systems in TypeScript and PostgreSQL.',
        'Design marketing campaigns and manage social media calendars for retail.',
      ),
    ).toBeLessThan(0.05);
  });

  it('recognises a lightly edited repost as near-identical', () => {
    const original =
      'We are hiring a backend engineer to build distributed systems in TypeScript. You will own services end to end, from design through deployment and monitoring.';
    const reposted =
      'We are hiring a backend engineer to build distributed systems in TypeScript. You will own services end to end, from design through deployment and observability.';
    expect(descriptionSimilarity(original, reposted)).toBeGreaterThan(0.85);
  });

  /**
   * Two different roles at one company share their boilerplate — benefits, the
   * equal-opportunity paragraph, the company blurb. A bag-of-words measure
   * calls those near-identical, which would make every second posting look like
   * a repost.
   */
  it('separates two different roles that share boilerplate', () => {
    const boilerplate =
      ' We offer competitive compensation, health insurance, and unlimited paid time off. We are an equal opportunity employer and value diversity at our company.';
    const backend = `We are hiring a senior backend engineer to design distributed data pipelines.${boilerplate}`;
    const designer = `We are hiring a product designer to lead research and visual direction.${boilerplate}`;

    expect(descriptionSimilarity(backend, designer)).toBeLessThan(0.6);
  });

  it('handles empty input without dividing by zero', () => {
    expect(descriptionSimilarity('', 'anything at all here')).toBe(0);
    expect(descriptionSimilarity('', '')).toBe(0);
  });
});

describe('repostCadence', () => {
  it('detects a regular monthly rhythm', () => {
    const cadence = repostCadence(
      [prior('2026-05-01'), prior('2026-06-01'), prior('2026-07-01')],
      iso('2026-08-01'),
    );
    expect(cadence).not.toBeNull();
    expect(cadence!).toBeGreaterThan(28);
    expect(cadence!).toBeLessThan(33);
  });

  it('reports no cadence when the intervals are irregular', () => {
    expect(
      repostCadence(
        [prior('2026-01-05'), prior('2026-03-20'), prior('2026-08-02')],
        iso('2026-08-20'),
      ),
    ).toBeNull();
  });

  it('needs more than two sightings before calling it a rhythm', () => {
    expect(repostCadence([prior('2026-07-01')], iso('2026-08-01'))).toBeNull();
  });

  /** Two sightings days apart are a scan artefact, not a reposting pattern. */
  it('ignores same-week repeats', () => {
    expect(
      repostCadence(
        [prior('2026-08-01'), prior('2026-08-02'), prior('2026-08-03')],
        iso('2026-08-04'),
      ),
    ).toBeNull();
  });
});

describe('assessFreshness — a genuinely new posting', () => {
  const result = assessFreshness({
    firstSeenAt: iso('2026-08-29'),
    lastSeenAt: iso('2026-08-31'),
    postedAt: iso('2026-08-28'),
    isActive: true,
    now: NOW,
  });

  it('is high confidence', () => {
    expect(result.confidence).toBe('high');
    expect(result.score).toBe(100);
  });

  it('reports no reposts', () => {
    expect(result.repostCount).toBe(0);
    expect(result.similarity).toBeNull();
  });

  it('raises no warning', () => {
    expect(result.warning).toBeNull();
  });

  it('says the claimed date is consistent with what it saw', () => {
    expect(result.signals.map((s) => s.code)).toContain('claimed_date_matches');
  });
});

describe('assessFreshness — a repeatedly reposted role', () => {
  const result = assessFreshness({
    firstSeenAt: iso('2026-08-30'),
    lastSeenAt: iso('2026-08-31'),
    postedAt: iso('2026-08-30'),
    isActive: true,
    priors: [
      prior('2026-04-17', 0.94),
      prior('2026-05-18', 0.94),
      prior('2026-06-17', 0.95),
      prior('2026-07-18', 0.93),
      prior('2026-08-01', 0.94),
    ],
    now: NOW,
  });

  it('is low confidence', () => {
    expect(result.confidence).toBe('low');
  });

  it('reports how long the role has really been on the market', () => {
    expect(result.originalFirstObservedAt).toBe(iso('2026-04-17'));
    expect(result.daysOnMarket).toBeGreaterThan(130);
    expect(result.repostCount).toBe(5);
  });

  it('contrasts the claimed date with the evidence', () => {
    const signal = result.signals.find((s) => s.code === 'claimed_date_optimistic');
    expect(signal).toBeDefined();
    expect(signal!.detail).toContain('2026-04-17');
  });

  it('warns explicitly rather than silently ranking it down', () => {
    expect(result.warning).toMatch(/evergreen|ghost/i);
  });

  it('surfaces the similarity that justified calling it a repost', () => {
    expect(result.similarity).toBeGreaterThan(0.9);
    expect(result.signals.map((s) => s.code)).toContain('identical_description');
  });
});

describe('assessFreshness — legitimate reposting', () => {
  /**
   * An employer hiring several people reposts the same role. That is not a
   * ghost listing, and treating it as one hides real openings — so a single
   * repost with a revised description stays moderate rather than dropping to
   * low.
   */
  it('treats one repost with a rewritten description as moderate, not low', () => {
    const result = assessFreshness({
      firstSeenAt: iso('2026-08-20'),
      lastSeenAt: iso('2026-08-31'),
      postedAt: iso('2026-08-20'),
      isActive: true,
      priors: [prior('2026-07-01', 0.55)],
      now: NOW,
    });

    expect(result.confidence).toBe('moderate');
    expect(result.warning).toBeNull();
    // The rewrite is visible: no "description unchanged" signal.
    expect(result.signals.map((s) => s.code)).not.toContain('identical_description');
  });

  it('never returns a score outside 0–100', () => {
    const extreme = assessFreshness({
      firstSeenAt: iso('2025-01-01'),
      lastSeenAt: iso('2026-08-31'),
      postedAt: iso('2026-08-30'),
      isActive: true,
      relistCount: 1,
      priors: Array.from({ length: 12 }, (_, i) =>
        prior(`2025-${String(i + 1).padStart(2, '0')}-01`),
      ),
      now: NOW,
    });
    expect(extreme.score).toBeGreaterThanOrEqual(0);
    expect(extreme.score).toBeLessThanOrEqual(100);
  });
});

describe('assessFreshness — evergreen listings', () => {
  it('flags a posting that has never closed in five months', () => {
    const result = assessFreshness({
      firstSeenAt: iso('2026-03-01'),
      lastSeenAt: iso('2026-08-31'),
      postedAt: iso('2026-03-01'),
      isActive: true,
      now: NOW,
    });

    expect(result.continuouslyOpenDays).toBeGreaterThan(150);
    expect(result.signals.map((s) => s.code)).toContain('continuously_open');
    expect(result.warning).toMatch(/continuously/i);
  });

  it('does not flag a closed posting for having been open a long time', () => {
    const result = assessFreshness({
      firstSeenAt: iso('2026-03-01'),
      lastSeenAt: iso('2026-08-01'),
      postedAt: iso('2026-03-01'),
      isActive: false,
      now: NOW,
    });
    expect(result.signals.map((s) => s.code)).not.toContain('continuously_open');
  });

  it('notes a posting that closed and came back', () => {
    const result = assessFreshness({
      firstSeenAt: iso('2026-08-01'),
      lastSeenAt: iso('2026-08-31'),
      postedAt: iso('2026-08-01'),
      isActive: true,
      relistCount: 1,
      now: NOW,
    });
    expect(result.signals.map((s) => s.code)).toContain('reappeared');
    expect(result.reappeared).toBe(true);
  });
});

describe('assessFreshness — missing data', () => {
  it('works when the employer publishes no date at all', () => {
    const result = assessFreshness({
      firstSeenAt: iso('2026-08-29'),
      lastSeenAt: iso('2026-08-31'),
      postedAt: null,
      isActive: true,
      now: NOW,
    });
    expect(result.confidence).toBe('high');
    expect(result.claimedPostedAt).toBeNull();
  });

  it('does not fault a posting for an unparseable date', () => {
    const result = assessFreshness({
      firstSeenAt: iso('2026-08-29'),
      lastSeenAt: iso('2026-08-31'),
      postedAt: 'not a date',
      isActive: true,
      now: NOW,
    });
    expect(result.confidence).toBe('high');
  });
});
