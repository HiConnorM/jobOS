import type {
  FreshnessAssessment,
  FreshnessConfidence,
  FreshnessInput,
  FreshnessSignal,
  PriorPosting,
} from '../types/freshness.js';

/**
 * Posting freshness and repost detection.
 *
 * A job board's "posted 2 days ago" is a claim by the publisher, and for a
 * meaningful share of listings it is not true in any useful sense: the same
 * role has been reposted every few weeks for months, or has sat continuously
 * open since spring. Applying to those is not free — it costs the hour that a
 * genuinely new opening deserved.
 *
 * JobOS already records when it first saw each posting, so it can say something
 * the publisher's date cannot: how long this role has *actually* been on the
 * market. That is strictly better evidence than a date the employer controls.
 *
 * The output is a signal, never a filter. Employers repost for legitimate
 * reasons — hiring several people, a req that genuinely reopened, a listing
 * refreshed after edits — so this reports what it observed and lets the reader
 * judge. Auto-rejecting reposts would hide real jobs.
 *
 * It lives in `shared` rather than `matching` because both the storage layer
 * (which records reposts as it inserts) and the analysis layer need it, and it
 * depends on nothing but its own types.
 */

/**
 * Thresholds.
 *
 * Chosen to be conservative: a posting is only called into question when the
 * observed history genuinely contradicts the claimed date, because the cost of
 * wrongly discouraging an application is higher than the cost of one wasted
 * hour.
 */
const NEAR_IDENTICAL = 0.92;
const EVERGREEN_DAYS = 150;
const STALE_CLAIM_DAYS = 21;
/** A repost cadence this regular reads as an always-open listing. */
const CADENCE_TOLERANCE_DAYS = 10;

const DAY_MS = 86_400_000;

function daysBetween(from: string, to: Date): number {
  const start = new Date(from).getTime();
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.floor((to.getTime() - start) / DAY_MS));
}

/**
 * Assess how fresh a posting really is.
 *
 * Starts from full confidence and deducts for each thing observed that
 * contradicts it, so a posting with no history and a plausible date keeps a
 * high score without having to earn it.
 */
export function assessFreshness(input: FreshnessInput): FreshnessAssessment {
  const now = input.now ?? new Date();
  const priors = [...(input.priors ?? [])].sort((a, b) =>
    a.firstSeenAt.localeCompare(b.firstSeenAt),
  );
  const signals: FreshnessSignal[] = [];

  const relists = input.relistCount ?? 0;
  const repostCount = priors.length + relists;
  const originalFirstObservedAt = priors[0]?.firstSeenAt ?? input.firstSeenAt;
  const daysOnMarket = daysBetween(originalFirstObservedAt, now);
  const continuouslyOpenDays = daysBetween(input.firstSeenAt, now);
  const closest = priors.reduce<PriorPosting | null>(
    (best, p) => (best === null || p.similarity > best.similarity ? p : best),
    null,
  );

  let score = 100;
  const deduct = (signal: FreshnessSignal): void => {
    signals.push(signal);
    score += signal.points;
  };

  if (repostCount === 0) {
    signals.push({
      code: 'first_observation',
      label: 'First time seen',
      points: 0,
      detail: 'No earlier posting of this role from this employer has been observed.',
    });
  } else {
    // Each repeat costs less than the last: the difference between one and two
    // is informative, between six and seven much less so.
    const penalty = Math.min(34, 12 + (repostCount - 1) * 7);
    deduct({
      code: 'repeated_postings',
      label: 'Reposted',
      points: -penalty,
      detail: `The same role has been posted ${repostCount + 1} times since ${originalFirstObservedAt.slice(0, 10)}.`,
    });

    if (closest && closest.similarity >= NEAR_IDENTICAL) {
      deduct({
        code: 'identical_description',
        label: 'Description unchanged',
        points: -10,
        detail: `${Math.round(closest.similarity * 100)}% identical to the previous posting, so this is a repost rather than a revised role.`,
      });
    }

    const cadence = repostCadence(priors, input.firstSeenAt);
    if (cadence !== null) {
      deduct({
        code: 'regular_cadence',
        label: 'Regular cadence',
        points: -16,
        detail: `Reposted roughly every ${Math.round(cadence)} days, which reads as a permanently open listing rather than a role being filled.`,
      });
    }
  }

  if (relists > 0) {
    deduct({
      code: 'reappeared',
      label: 'Closed then relisted',
      points: -8,
      detail: `This posting disappeared and returned ${relists === 1 ? 'once' : `${relists} times`}, so the earlier close was not a hire.`,
    });
  }

  if (input.isActive && continuouslyOpenDays >= EVERGREEN_DAYS) {
    deduct({
      code: 'continuously_open',
      label: 'Open for a long time',
      points: -20,
      detail: `Listed continuously for ${continuouslyOpenDays} days without closing.`,
    });
  }

  // The publisher's date against what was actually observed.
  if (input.postedAt) {
    const claimedAgeDays = daysBetween(input.postedAt, now);
    const understated = daysOnMarket - claimedAgeDays;

    if (understated >= STALE_CLAIM_DAYS) {
      deduct({
        code: 'claimed_date_optimistic',
        label: 'Claimed date is newer than the evidence',
        points: -14,
        detail: `The employer says ${input.postedAt.slice(0, 10)}, but an equivalent posting has been on the market since ${originalFirstObservedAt.slice(0, 10)} — ${understated} days earlier.`,
      });
    } else if (repostCount === 0) {
      signals.push({
        code: 'claimed_date_matches',
        label: 'Claimed date is consistent',
        points: 0,
        detail: 'Nothing observed contradicts the employer’s posting date.',
      });
    }
  }

  score = Math.max(0, Math.min(100, score));
  const confidence: FreshnessConfidence = score >= 75 ? 'high' : score >= 45 ? 'moderate' : 'low';

  return {
    confidence,
    score,
    claimedPostedAt: input.postedAt,
    firstObservedAt: input.firstSeenAt,
    originalFirstObservedAt,
    repostCount,
    similarity: closest?.similarity ?? null,
    daysOnMarket,
    continuouslyOpenDays,
    reappeared: relists > 0,
    signals,
    warning: warningFor(confidence, repostCount, input.isActive, continuouslyOpenDays),
  };
}

function warningFor(
  confidence: FreshnessConfidence,
  repostCount: number,
  isActive: boolean,
  openDays: number,
): string | null {
  if (confidence === 'low' && repostCount >= 3) {
    return 'Possible evergreen or ghost listing — this role has been reposted repeatedly.';
  }
  if (isActive && openDays >= EVERGREEN_DAYS) {
    return `Open continuously for ${openDays} days, which often means a pipeline listing rather than an active search.`;
  }
  if (confidence === 'low') {
    return 'The observed history does not support the claimed posting date.';
  }
  return null;
}

/**
 * Detect a regular reposting rhythm.
 *
 * A role reposted at irregular intervals is probably being genuinely refilled;
 * one that reappears every thirty days like clockwork is a standing listing.
 * Returns the average interval when it is regular, otherwise null.
 */
export function repostCadence(priors: PriorPosting[], currentFirstSeen: string): number | null {
  const dates = [...priors.map((p) => p.firstSeenAt), currentFirstSeen]
    .map((d) => new Date(d).getTime())
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);

  if (dates.length < 3) return null;

  const gaps: number[] = [];
  for (let i = 1; i < dates.length; i++) gaps.push((dates[i]! - dates[i - 1]!) / DAY_MS);

  const mean = gaps.reduce((sum, g) => sum + g, 0) / gaps.length;
  if (mean < 5) return null; // Same-week duplicates are a scan artefact, not a cadence.

  const spread = Math.max(...gaps) - Math.min(...gaps);
  return spread <= CADENCE_TOLERANCE_DAYS ? mean : null;
}
