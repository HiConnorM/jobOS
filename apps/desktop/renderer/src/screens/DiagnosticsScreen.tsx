import { useState } from 'react';
import type { LogLevel } from '@jobos/shared';
import { formatBytes, formatRelativeDate } from '@jobos/shared';
import { Badge, Button, Card, SectionTitle, Select } from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

const LEVEL_TONE: Record<LogLevel, 'neutral' | 'info' | 'warning' | 'danger'> = {
  debug: 'neutral',
  info: 'info',
  warn: 'warning',
  error: 'danger',
};

/** Local diagnostics. Nothing here is ever transmitted anywhere. */
export function DiagnosticsScreen() {
  const { toast, dataVersion } = useApp();
  const [level, setLevel] = useState<LogLevel>('info');

  const info = useQuery('diagnostics:info', undefined, { deps: [dataVersion] });
  const logs = useQuery('diagnostics:logs', { level, limit: 250 }, { deps: [dataVersion] });
  const history = useQuery('scan:history', { limit: 10 }, { deps: [dataVersion] });

  return (
    <ScreenLayout
      title="Diagnostics"
      subtitle="Local logs and system information"
      actions={
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            await invoke('diagnostics:clearLogs');
            logs.refetch();
            toast('Logs cleared', 'success');
          }}
        >
          Clear logs
        </Button>
      }
    >
      <Page width={1080}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
          <section>
            <SectionTitle>System</SectionTitle>
            {info.loading && !info.data ? (
              <LoadingBlock />
            ) : info.data ? (
              <Card>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
                    gap: 'var(--space-4)',
                    fontSize: 'var(--text-sm)',
                  }}
                >
                  <InfoRow label="JobOS" value={info.data.appVersion} />
                  <InfoRow label="Electron" value={info.data.electronVersion} />
                  <InfoRow label="Node" value={info.data.nodeVersion} />
                  <InfoRow label="Chromium" value={info.data.chromeVersion} />
                  <InfoRow label="Platform" value={info.data.platform} />
                  <InfoRow label="Database size" value={formatBytes(info.data.databaseSizeBytes)} />
                  <InfoRow
                    label="Jobs stored"
                    value={`${info.data.jobCount} (${info.data.activeJobCount} active)`}
                  />
                  <InfoRow label="Sources" value={String(info.data.configuredSourceCount)} />
                  <InfoRow label="Employers" value={String(info.data.employerCount)} />
                  <InfoRow label="Applications" value={String(info.data.applicationCount)} />
                  <InfoRow label="Local AI" value={info.data.aiProviderLabel} />
                </div>
                <div
                  style={{
                    marginTop: 'var(--space-4)',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--text-tertiary)',
                    wordBreak: 'break-all',
                  }}
                >
                  <span style={{ fontWeight: 600 }}>Database: </span>
                  <code style={{ fontFamily: 'var(--font-mono)' }}>{info.data.databasePath}</code>
                </div>
              </Card>
            ) : null}
          </section>

          <section>
            <SectionTitle>Recent scans</SectionTitle>
            <Card padding="0">
              {(history.data ?? []).length === 0 ? (
                <div
                  style={{
                    padding: 'var(--space-5)',
                    fontSize: 'var(--text-sm)',
                    color: 'var(--text-tertiary)',
                    textAlign: 'center',
                  }}
                >
                  No scans have run yet.
                </div>
              ) : (
                (history.data ?? []).map((run, index) => (
                  <details
                    key={run.id}
                    style={{
                      borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)',
                      padding: 'var(--space-3) var(--space-4)',
                    }}
                  >
                    <summary
                      style={{
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 'var(--space-3)',
                        fontSize: 'var(--text-sm)',
                      }}
                    >
                      <Badge
                        tone={
                          run.status === 'completed'
                            ? 'success'
                            : run.status === 'cancelled'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {run.status}
                      </Badge>
                      <span style={{ color: 'var(--text-secondary)' }}>
                        {formatRelativeDate(run.startedAt)}
                      </span>
                      <span style={{ color: 'var(--text-tertiary)', fontSize: 'var(--text-xs)' }}>
                        {run.jobsFetched} fetched · {run.jobsAdded} new · {run.jobsUpdated} updated
                        {run.jobsClosed > 0 ? ` · ${run.jobsClosed} closed` : ''}
                        {run.sourcesFailed > 0 ? ` · ${run.sourcesFailed} failed` : ''}
                      </span>
                      {run.durationMs !== null ? (
                        <span
                          style={{
                            marginLeft: 'auto',
                            fontFamily: 'var(--font-mono)',
                            fontSize: 'var(--text-2xs)',
                            color: 'var(--text-tertiary)',
                          }}
                        >
                          {(run.durationMs / 1000).toFixed(1)}s
                        </span>
                      ) : null}
                    </summary>
                    <div
                      style={{
                        marginTop: 'var(--space-3)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 3,
                      }}
                    >
                      {run.results.map((result) => (
                        <div
                          key={`${result.sourceId}-${result.sourceName}`}
                          style={{
                            display: 'flex',
                            gap: 'var(--space-2)',
                            fontSize: 'var(--text-xs)',
                            alignItems: 'center',
                          }}
                        >
                          <span
                            style={{
                              color: result.ok ? 'var(--success)' : 'var(--danger)',
                              width: 12,
                            }}
                          >
                            {result.ok ? '✓' : '✕'}
                          </span>
                          <span style={{ minWidth: 170, color: 'var(--text-secondary)' }}>
                            {result.sourceName}
                          </span>
                          <span style={{ color: 'var(--text-tertiary)' }}>
                            {result.ok
                              ? `${result.fetched} jobs (${result.added} new, ${result.duplicates} duplicate${result.promotions > 0 ? `, ${result.promotions} promoted` : ''})`
                              : result.error}
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                ))
              )}
            </Card>
          </section>

          <section>
            <SectionTitle
              action={
                <div style={{ width: 130 }}>
                  <Select
                    value={level}
                    onChange={setLevel}
                    ariaLabel="Minimum log level"
                    options={[
                      { value: 'debug' as const, label: 'Debug+' },
                      { value: 'info' as const, label: 'Info+' },
                      { value: 'warn' as const, label: 'Warnings+' },
                      { value: 'error' as const, label: 'Errors only' },
                    ]}
                  />
                </div>
              }
            >
              Logs
            </SectionTitle>
            <Card padding="0">
              <div
                style={{
                  maxHeight: 460,
                  overflowY: 'auto',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 'var(--text-2xs)',
                }}
              >
                {(logs.data ?? []).length === 0 ? (
                  <div
                    style={{
                      padding: 'var(--space-5)',
                      textAlign: 'center',
                      color: 'var(--text-tertiary)',
                      fontFamily: 'var(--font-sans)',
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    No log entries at this level.
                  </div>
                ) : (
                  (logs.data ?? []).map((entry) => (
                    <div
                      key={entry.id}
                      style={{
                        display: 'flex',
                        gap: 'var(--space-2)',
                        padding: '3px var(--space-4)',
                        borderBottom: '1px solid var(--border-subtle)',
                        alignItems: 'baseline',
                      }}
                    >
                      <span style={{ color: 'var(--text-disabled)', flexShrink: 0 }}>
                        {entry.createdAt.slice(11, 19)}
                      </span>
                      <Badge tone={LEVEL_TONE[entry.level]}>{entry.level}</Badge>
                      <span style={{ color: 'var(--text-tertiary)', flexShrink: 0, minWidth: 110 }}>
                        {entry.scope}
                      </span>
                      <span style={{ color: 'var(--text-secondary)', wordBreak: 'break-word' }}>
                        {entry.message}
                        {entry.context ? (
                          <span style={{ color: 'var(--text-disabled)' }}>
                            {' '}
                            {JSON.stringify(entry.context)}
                          </span>
                        ) : null}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </section>
        </div>
      </Page>
    </ScreenLayout>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div
        style={{
          fontSize: 'var(--text-2xs)',
          textTransform: 'uppercase',
          letterSpacing: 0.5,
          color: 'var(--text-tertiary)',
          fontWeight: 600,
        }}
      >
        {label}
      </div>
      <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-primary)', marginTop: 2 }}>
        {value}
      </div>
    </div>
  );
}
