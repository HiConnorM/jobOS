/**
 * Posting freshness types.
 *
 * These cross the IPC boundary, so they live here rather than beside the
 * assessment logic in `@jobos/matching`.
 *
 * The idea they express: a publisher's "posted 2 days ago" is a claim, and
 * JobOS's own record of when it first saw a posting is evidence. Where the two
 * disagree, the evidence is reported alongside the claim rather than replacing
 * it, and the reader decides.
 */

export type FreshnessConfidence = 'high' | 'moderate' | 'low';

export interface FreshnessSignal {
  code:
    | 'first_observation'
    | 'claimed_date_matches'
    | 'claimed_date_optimistic'
    | 'repeated_postings'
    | 'regular_cadence'
    | 'reappeared'
    | 'continuously_open'
    | 'identical_description';
  label: string;
  /** Negative values reduce confidence; positive raise it. */
  points: number;
  detail: string;
}

/** One prior sighting of what appears to be the same role. */
export interface PriorPosting {
  jobId: number;
  firstSeenAt: string;
  lastSeenAt: string;
  closedAt: string | null;
  /** Similarity to the posting being assessed, 0–1. */
  similarity: number;
}

export interface FreshnessInput {
  /** When JobOS first saw this exact posting. */
  firstSeenAt: string;
  lastSeenAt: string;
  /** What the employer says. May be absent, and may be untrue. */
  postedAt: string | null;
  /** Whether the posting is currently listed. */
  isActive: boolean;
  /**
   * Times this same row was closed and relisted.
   *
   * A relisted role keeps the same employer, title, and location, so it updates
   * the original row rather than creating a second one — meaning it leaves no
   * trace in `priors` and has to be counted separately. Reposts that *did*
   * create their own row arrive through `priors`; the two never overlap.
   */
  relistCount?: number;
  /** Earlier postings of the same role by the same employer, oldest first. */
  priors?: PriorPosting[];
  now?: Date;
}

export interface FreshnessAssessment {
  confidence: FreshnessConfidence;
  /** 0–100. Only meaningful relative to other postings. */
  score: number;
  claimedPostedAt: string | null;
  firstObservedAt: string;
  /** When the earliest equivalent posting was first seen. */
  originalFirstObservedAt: string;
  repostCount: number;
  /** Similarity to the closest prior posting, when there is one. */
  similarity: number | null;
  /** Days this role has been on the market, counting prior postings. */
  daysOnMarket: number;
  /** Days this particular posting has been continuously listed. */
  continuouslyOpenDays: number;
  reappeared: boolean;
  signals: FreshnessSignal[];
  /** Set when the pattern is worth an explicit caution. */
  warning: string | null;
}

export const FRESHNESS_LABELS: Record<FreshnessConfidence, string> = {
  high: 'High',
  moderate: 'Moderate',
  low: 'Low',
};
