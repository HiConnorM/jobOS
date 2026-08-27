import { useMemo, useState } from 'react';
import type { ApplicationStatus } from '@jobos/shared';
import { APPLICATION_STATUS_LABELS, INTERVIEW_STATUSES, formatRelativeDate } from '@jobos/shared';
import { Badge, Button, Card, EmptyState, ScoreBadge, Select } from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

/** The pipeline columns, in the order a job moves through them. */
const PIPELINE: ApplicationStatus[] = [
  'saved',
  'apply',
  'applied',
  'recruiter_screen',
  'interview',
  'technical_interview',
  'final_interview',
  'offer',
];

const ALL_STATUSES: ApplicationStatus[] = [
  ...PIPELINE,
  'rejected',
  'withdrawn',
  'skipped',
  'discovered',
];

export function ApplicationsScreen() {
  const { toast, refreshData, dataVersion, openJob } = useApp();
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | ApplicationStatus>('active');

  const statuses = useMemo<ApplicationStatus[] | undefined>(() => {
    if (statusFilter === 'all') return undefined;
    if (statusFilter === 'active') return PIPELINE;
    return [statusFilter];
  }, [statusFilter]);

  const applications = useQuery(
    'applications:list',
    { ...(statuses ? { statuses } : {}), limit: 300, offset: 0 },
    { deps: [dataVersion] },
  );

  // Memoised so the grouping below is not recomputed on every render.
  const items = useMemo(() => applications.data?.items ?? [], [applications.data]);

  const grouped = useMemo(() => {
    const map = new Map<ApplicationStatus, typeof items>();
    for (const status of ALL_STATUSES) map.set(status, []);
    for (const item of items) {
      const bucket = map.get(item.status);
      if (bucket) bucket.push(item);
    }
    return map;
  }, [items]);

  const setStatus = async (jobId: number, status: ApplicationStatus): Promise<void> => {
    try {
      await invoke('applications:setStatus', { jobId, status });
      toast(`Moved to ${APPLICATION_STATUS_LABELS[status]}`, 'success');
      refreshData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update', 'danger');
    }
  };

  const visibleStatuses = statusFilter === 'active' ? PIPELINE : ALL_STATUSES;

  return (
    <ScreenLayout
      title="Applications"
      subtitle={`${applications.data?.total ?? 0} tracked`}
      actions={
        <Button
          size="sm"
          onClick={async () => {
            const result = await invoke('export:applicationsCsv');
            if (result) toast(`Exported ${result.rows} applications`, 'success');
          }}
        >
          Export CSV
        </Button>
      }
      toolbar={
        <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
          <div style={{ width: 220 }}>
            <Select
              value={statusFilter}
              onChange={setStatusFilter}
              ariaLabel="Filter by status"
              options={[
                { value: 'active' as const, label: 'Active pipeline' },
                { value: 'all' as const, label: 'Everything' },
                ...ALL_STATUSES.map((s) => ({ value: s, label: APPLICATION_STATUS_LABELS[s] })),
              ]}
            />
          </div>
        </div>
      }
    >
      <Page width={1180}>
        {applications.loading && items.length === 0 ? (
          <LoadingBlock />
        ) : applications.error ? (
          <ErrorBlock message={applications.error} onRetry={applications.refetch} />
        ) : items.length === 0 ? (
          <EmptyState
            title="Nothing in the pipeline yet"
            description="Jobs you save, mark to apply, or apply to appear here so you can track what happens next."
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
            {visibleStatuses.map((status) => {
              const bucket = grouped.get(status) ?? [];
              if (bucket.length === 0) return null;

              const isInterview = (INTERVIEW_STATUSES as readonly string[]).includes(status);

              return (
                <section key={status}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                      marginBottom: 'var(--space-2)',
                    }}
                  >
                    <h2
                      style={{
                        fontSize: 'var(--text-xs)',
                        fontWeight: 600,
                        letterSpacing: 0.6,
                        textTransform: 'uppercase',
                        color: isInterview ? 'var(--accent)' : 'var(--text-tertiary)',
                      }}
                    >
                      {APPLICATION_STATUS_LABELS[status]}
                    </h2>
                    <Badge tone={isInterview ? 'accent' : 'neutral'}>{bucket.length}</Badge>
                  </div>

                  <Card padding="0">
                    {bucket.map((item, index) => (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 'var(--space-3)',
                          padding: 'var(--space-3) var(--space-4)',
                          borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)',
                        }}
                      >
                        <ScoreBadge score={item.job.score} size="sm" />

                        <button
                          type="button"
                          onClick={() => openJob(item.jobId)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            textAlign: 'left',
                            cursor: 'pointer',
                          }}
                        >
                          <div
                            style={{
                              fontSize: 'var(--text-sm)',
                              fontWeight: 500,
                              color: 'var(--text-primary)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {item.job.title}
                          </div>
                          <div
                            style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}
                          >
                            {item.job.companyName}
                            {item.appliedAt
                              ? ` · applied ${formatRelativeDate(item.appliedAt)}`
                              : ''}
                            {item.resumeVariant
                              ? ` · ${item.resumeVariant.replace(/_/g, ' ')} resume`
                              : ''}
                          </div>
                        </button>

                        <div style={{ width: 175 }}>
                          <Select
                            value={item.status}
                            onChange={(next) => void setStatus(item.jobId, next)}
                            ariaLabel={`Status for ${item.job.title}`}
                            options={ALL_STATUSES.map((s) => ({
                              value: s,
                              label: APPLICATION_STATUS_LABELS[s],
                            }))}
                          />
                        </div>

                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void invoke('jobs:openExternal', { url: item.job.applyUrl })
                          }
                          title="Open the employer posting"
                        >
                          Open
                        </Button>
                      </div>
                    ))}
                  </Card>
                </section>
              );
            })}
          </div>
        )}
      </Page>
    </ScreenLayout>
  );
}
