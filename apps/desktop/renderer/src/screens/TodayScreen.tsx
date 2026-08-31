import { useMemo, useState } from 'react';
import type { JobListItem } from '@jobos/shared';
import { formatRelativeDate } from '@jobos/shared';
import { Badge, Button, Callout, Card, EmptyState, ScoreBadge } from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';
import { JobDetailPane } from '../components/JobDetailPane.js';

/**
 * The daily queue.
 *
 * The rest of the app is a database you can query; this screen is the one that
 * respects your time. It answers a single question — what should I look at
 * today — with a short, finite list you can actually finish, rather than a
 * ranked infinity that never resolves.
 *
 * Jobs leave the queue when you act on them, so tomorrow brings different ones.
 * Nothing is lost by not looking: an unreviewed job stays pending until it is
 * shown, which is why the list is drawn from everything unseen rather than only
 * from what arrived since the last scan.
 */
export function TodayScreen() {
  const { toast, refreshData, dataVersion } = useApp();
  const digest = useQuery('digest:today', { limit: 20 }, { deps: [dataVersion] });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);

  const items = useMemo(() => digest.data?.items ?? [], [digest.data]);
  const pending = digest.data?.pending ?? 0;

  const finish = async (): Promise<void> => {
    if (items.length === 0) return;
    setFinishing(true);
    try {
      await invoke('digest:markSeen', { jobIds: items.map((i) => i.id) });
      toast(`Cleared ${items.length} from today’s queue`, 'success');
      setSelectedId(null);
      digest.refetch();
      refreshData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update the queue', 'danger');
    } finally {
      setFinishing(false);
    }
  };

  const dismissOne = async (job: JobListItem): Promise<void> => {
    await invoke('digest:markSeen', { jobIds: [job.id] });
    if (selectedId === job.id) setSelectedId(null);
    digest.refetch();
  };

  return (
    <ScreenLayout
      title="Today"
      subtitle={
        digest.loading && !digest.data
          ? undefined
          : `${items.length} to review${pending > items.length ? ` · ${pending - items.length} more waiting` : ''}`
      }
      actions={
        items.length > 0 ? (
          <Button size="sm" onClick={() => void finish()} loading={finishing}>
            Clear the queue
          </Button>
        ) : undefined
      }
      scroll={false}
    >
      <div style={{ display: 'flex', height: '100%', minHeight: 0 }}>
        <div style={{ flex: selectedId ? '1 1 54%' : '1 1 100%', overflowY: 'auto', minWidth: 0 }}>
          <Page width={selectedId ? 760 : 980}>
            {digest.loading && !digest.data ? (
              <LoadingBlock />
            ) : digest.error ? (
              <ErrorBlock message={digest.error} onRetry={digest.refetch} />
            ) : items.length === 0 ? (
              <EmptyState
                title={pending === 0 ? 'Nothing waiting' : 'Queue cleared'}
                description={
                  pending === 0
                    ? 'Run a scan to find new postings. Anything that scores well will appear here.'
                    : 'You have worked through everything shown today. Run a scan, or check Discover for the full list.'
                }
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <Callout tone="info">
                  Ranked by fit against your resume, best first. Acting on a job — applying, or
                  marking it not for you — takes it off tomorrow’s list.
                </Callout>

                {items.map((job, index) => (
                  <DigestRow
                    key={job.id}
                    job={job}
                    rank={index + 1}
                    selected={selectedId === job.id}
                    onSelect={() => setSelectedId(job.id === selectedId ? null : job.id)}
                    onDismiss={() => void dismissOne(job)}
                    onOpen={() => void invoke('jobs:openExternal', { url: job.applyUrl })}
                  />
                ))}
              </div>
            )}
          </Page>
        </div>

        {selectedId !== null ? (
          <div
            style={{
              flex: '1 1 46%',
              minWidth: 380,
              borderLeft: '1px solid var(--border-subtle)',
              overflowY: 'auto',
              background: 'var(--bg-surface)',
            }}
          >
            <JobDetailPane jobId={selectedId} onClose={() => setSelectedId(null)} />
          </div>
        ) : null}
      </div>
    </ScreenLayout>
  );
}

function DigestRow({
  job,
  rank,
  selected,
  onSelect,
  onDismiss,
  onOpen,
}: {
  job: JobListItem;
  rank: number;
  selected: boolean;
  onSelect: () => void;
  onDismiss: () => void;
  onOpen: () => void;
}) {
  return (
    <Card padding="0">
      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect();
          }
        }}
        style={{
          display: 'flex',
          gap: 'var(--space-3)',
          padding: 'var(--space-3) var(--space-4)',
          cursor: 'pointer',
          alignItems: 'flex-start',
          borderLeft: `2px solid ${selected ? 'var(--accent)' : 'transparent'}`,
          background: selected ? 'var(--bg-selected)' : 'transparent',
        }}
      >
        <div
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 'var(--text-xs)',
            color: 'var(--text-tertiary)',
            width: 20,
            paddingTop: 3,
            flexShrink: 0,
          }}
        >
          {rank}
        </div>

        <div style={{ flexShrink: 0, paddingTop: 1 }}>
          <ScoreBadge score={job.score} />
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>{job.title}</div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', marginTop: 2 }}>
            {job.employerName} · {job.locationLabel}
            {job.salaryLabel ? ` · ${job.salaryLabel}` : ''}
          </div>
          <div
            style={{
              display: 'flex',
              gap: 5,
              marginTop: 5,
              flexWrap: 'wrap',
              alignItems: 'center',
            }}
          >
            <Badge tone={job.remoteType === 'remote' ? 'success' : 'neutral'}>
              {job.remoteType}
            </Badge>
            {job.degreeRequired ? <Badge tone="warning">degree required</Badge> : null}
            {job.clearanceRequired ? <Badge tone="warning">clearance</Badge> : null}
            {job.freshness !== 'high' ? (
              <Badge
                tone={job.freshness === 'low' ? 'danger' : 'warning'}
                title={
                  job.repostCount > 0
                    ? `This role has been posted ${job.repostCount + 1} times`
                    : 'This posting has been on the market a while'
                }
              >
                {job.freshness === 'low' ? 'possible repost' : 'not new'}
              </Badge>
            ) : null}
            <span style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)' }}>
              found {formatRelativeDate(job.firstSeenAt)}
              {job.canonicalSourceName ? ` · via ${job.canonicalSourceName}` : ''}
            </span>
          </div>
        </div>

        {/* Stops the row's own click from firing when an action is pressed. */}
        <div
          style={{ display: 'flex', gap: 'var(--space-1)', flexShrink: 0 }}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          role="presentation"
        >
          <Button size="sm" variant="ghost" onClick={onOpen}>
            Open ↗
          </Button>
          <Button
            size="sm"
            variant="ghost"
            title="Take this off the list without acting on it"
            onClick={onDismiss}
          >
            Skip
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** Exported for the sidebar badge, which shows how many are waiting. */
export function useDigestCount(): number {
  const { dataVersion } = useApp();
  const digest = useQuery('digest:today', { limit: 1 }, { deps: [dataVersion] });
  return digest.data?.pending ?? 0;
}
