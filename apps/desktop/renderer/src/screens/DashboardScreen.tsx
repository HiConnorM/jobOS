import { MATCH_TIER_LABELS, formatRelativeDate } from '@jobos/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ScoreBadge,
  SectionTitle,
  Stat,
  TIER_COLORS,
} from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

/**
 * The daily landing screen.
 *
 * Its job is to answer "what should I do right now" in one glance: how many new
 * jobs arrived, how many are worth opening, and what is in flight. The tier
 * buttons are the primary call to action — they drop straight into a filtered
 * Discover queue.
 */
export function DashboardScreen() {
  const { navigate, dataVersion, toast, scanProgress } = useApp();
  const summary = useQuery('dashboard:summary', undefined, { deps: [dataVersion] });

  if (summary.loading && !summary.data) {
    return (
      <ScreenLayout title="Dashboard">
        <LoadingBlock />
      </ScreenLayout>
    );
  }
  if (summary.error) {
    return (
      <ScreenLayout title="Dashboard">
        <ErrorBlock message={summary.error} onRetry={summary.refetch} />
      </ScreenLayout>
    );
  }
  if (!summary.data) return null;

  const data = summary.data;
  const hasJobs = data.totalJobs > 0;

  return (
    <ScreenLayout
      title="Dashboard"
      subtitle={
        data.lastScanAt
          ? `Last scan ${formatRelativeDate(data.lastScanAt)}${data.nextScanAt ? ` · next ${formatRelativeDate(data.nextScanAt)}` : ''}`
          : 'No scan has run yet'
      }
      actions={
        <Button
          variant="primary"
          size="sm"
          loading={Boolean(scanProgress) || data.scanRunning}
          onClick={async () => {
            try {
              toast('Scan started');
              await invoke('scan:run', {});
            } catch (err) {
              toast(err instanceof Error ? err.message : 'Scan failed', 'danger');
            }
          }}
        >
          Scan now
        </Button>
      }
    >
      <Page>
        {!hasJobs ? (
          <EmptyState
            title="No jobs discovered yet"
            description="JobOS scans the sources in your registry — employer job boards and remote-work boards alike. Run your first scan to populate the queue."
            action={
              <Button variant="primary" onClick={() => void invoke('scan:run', {})}>
                Run the first scan
              </Button>
            }
          />
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: 'var(--space-4)',
                marginBottom: 'var(--space-6)',
              }}
            >
              <Card>
                <Stat
                  label="New today"
                  value={data.newJobsToday}
                  hint={`${data.newJobsThisWeek} this week`}
                />
              </Card>
              <Card>
                <Stat
                  label="High fit open"
                  value={data.highFitOpen}
                  tone="success"
                  hint="80%+ not yet actioned"
                />
              </Card>
              <Card>
                <Stat
                  label="Applied this week"
                  value={data.applicationsThisWeek}
                  hint={`${data.applicationsTotal} all time`}
                />
              </Card>
              <Card>
                <Stat
                  label="In interview"
                  value={data.interviewsActive}
                  tone={data.interviewsActive > 0 ? 'accent' : undefined}
                />
              </Card>
              <Card>
                <Stat
                  label="Offers"
                  value={data.offers}
                  tone={data.offers > 0 ? 'success' : undefined}
                />
              </Card>
            </div>

            <div style={{ marginBottom: 'var(--space-6)' }}>
              <SectionTitle>Your queue</SectionTitle>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 'var(--space-3)',
                }}
              >
                {(['excellent', 'strong', 'possible', 'deprioritized'] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => navigate('discover')}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-3)',
                      padding: 'var(--space-4)',
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      borderLeft: `3px solid ${TIER_COLORS[tier].fg}`,
                      borderRadius: 'var(--radius-lg)',
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'background var(--transition)',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.background = 'var(--bg-raised)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'var(--bg-surface)';
                    }}
                  >
                    <div
                      style={{
                        fontSize: 'var(--text-xl)',
                        fontWeight: 600,
                        fontVariantNumeric: 'tabular-nums',
                        color: TIER_COLORS[tier].fg,
                        minWidth: 40,
                      }}
                    >
                      {data.tierCounts[tier]}
                    </div>
                    <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                      {MATCH_TIER_LABELS[tier]}
                      {tier !== 'deprioritized' ? 'es' : ''}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <SectionTitle
                action={
                  <Button size="sm" variant="ghost" onClick={() => navigate('discover')}>
                    View all
                  </Button>
                }
              >
                Recently discovered
              </SectionTitle>
              <Card padding="0">
                {data.recentJobs.length === 0 ? (
                  <div
                    style={{
                      padding: 'var(--space-6)',
                      textAlign: 'center',
                      color: 'var(--text-tertiary)',
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    Nothing new since the last scan.
                  </div>
                ) : (
                  data.recentJobs.map((job, index) => (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => navigate('discover')}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 'var(--space-3)',
                        width: '100%',
                        padding: 'var(--space-3) var(--space-4)',
                        background: 'transparent',
                        border: 'none',
                        borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)',
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = 'var(--bg-hover)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = 'transparent';
                      }}
                    >
                      <ScoreBadge score={job.score} tier={job.tier} size="sm" />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 'var(--text-sm)',
                            fontWeight: 500,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {job.title}
                        </div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
                          {job.employerName} · {job.locationLabel}
                        </div>
                      </div>
                      {job.salaryLabel ? (
                        <Badge tone="neutral" mono>
                          {job.salaryLabel}
                        </Badge>
                      ) : null}
                      <span
                        style={{
                          fontSize: 'var(--text-xs)',
                          color: 'var(--text-tertiary)',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {formatRelativeDate(job.firstSeenAt)}
                      </span>
                    </button>
                  ))
                )}
              </Card>
            </div>

            <div
              style={{
                marginTop: 'var(--space-6)',
                fontSize: 'var(--text-xs)',
                color: 'var(--text-tertiary)',
                display: 'flex',
                gap: 'var(--space-4)',
              }}
            >
              <span>{data.activeJobs.toLocaleString()} active postings</span>
              <span>{data.totalJobs.toLocaleString()} stored</span>
              <span>{data.sourcesEnabled} sources enabled</span>
            </div>
          </>
        )}
      </Page>
    </ScreenLayout>
  );
}
