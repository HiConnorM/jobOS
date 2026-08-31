import type { FreshnessAssessment } from '@jobos/shared';
import { FRESHNESS_LABELS, formatRelativeDate } from '@jobos/shared';
import { Badge, Callout } from '@jobos/ui';

/**
 * What JobOS observed about a posting's age, next to what the employer claims.
 *
 * Both are shown, always, because they are different kinds of statement: the
 * employer's date is a claim they control, and the first-observed date is
 * evidence JobOS gathered. Where they disagree that is worth seeing, and where
 * they agree the agreement is itself reassuring.
 *
 * Nothing here filters. A repost is often a company hiring several people, and
 * quietly demoting those would hide real openings.
 */
export function FreshnessPanel({ freshness }: { freshness: FreshnessAssessment }) {
  const tone =
    freshness.confidence === 'high'
      ? 'success'
      : freshness.confidence === 'moderate'
        ? 'warning'
        : 'danger';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      <div
        style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}
      >
        <Badge tone={tone}>Freshness: {FRESHNESS_LABELS[freshness.confidence]}</Badge>
        {freshness.repostCount > 0 ? (
          <Badge tone="neutral">
            reposted {freshness.repostCount} {freshness.repostCount === 1 ? 'time' : 'times'}
          </Badge>
        ) : null}
        {freshness.similarity !== null ? (
          <Badge tone="neutral" mono>
            {Math.round(freshness.similarity * 100)}% identical
          </Badge>
        ) : null}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <Row
          label="Employer says posted"
          value={freshness.claimedPostedAt ? formatDate(freshness.claimedPostedAt) : 'not stated'}
        />
        <Row label="JobOS first saw it" value={formatDate(freshness.firstObservedAt)} />
        {freshness.originalFirstObservedAt !== freshness.firstObservedAt ? (
          <Row
            label="Equivalent posting first seen"
            value={`${formatDate(freshness.originalFirstObservedAt)} · ${freshness.daysOnMarket} days on the market`}
            emphasis
          />
        ) : null}
        {freshness.reappeared ? (
          <Row label="History" value="Closed, then relisted" emphasis />
        ) : null}
      </div>

      {freshness.warning ? <Callout tone="warning">{freshness.warning}</Callout> : null}

      {/*
        The reasoning, not just the verdict. A confidence score nobody can
        interrogate is only worth as much as the reader's trust in it.
      */}
      {freshness.signals.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 2 }}>
          {freshness.signals.map((signal) => (
            <div
              key={signal.code}
              style={{
                fontSize: 'var(--text-2xs)',
                color: 'var(--text-tertiary)',
                lineHeight: 1.55,
              }}
            >
              <span
                style={{ color: signal.points < 0 ? 'var(--warning)' : 'var(--text-tertiary)' }}
              >
                {signal.points < 0 ? '−' : '·'}
              </span>{' '}
              {signal.detail}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Row({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'baseline' }}>
      <div
        style={{
          fontSize: 'var(--text-2xs)',
          color: 'var(--text-tertiary)',
          minWidth: 170,
          flexShrink: 0,
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: 'var(--text-xs)',
          color: emphasis ? 'var(--warning)' : 'var(--text-secondary)',
        }}
      >
        {value}
      </div>
    </div>
  );
}

/** Absolute date plus how long ago, since both matter here. */
function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const absolute = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${absolute} (${formatRelativeDate(iso)})`;
}
