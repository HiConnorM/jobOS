import { useMemo, useState } from 'react';
import type { SourceConfig, SourceKind, SourceTestResult } from '@jobos/shared';
import { SOURCE_KIND_LABELS, formatRelativeDate } from '@jobos/shared';
import { Badge, Button, Callout, Card, Checkbox, Field, Modal, Select, TextInput } from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

/**
 * The Sources screen replaces the old Companies screen.
 *
 * The rename matters: an Ashby board is one employer, while Remote OK is
 * hundreds. Grouping by source kind makes that distinction visible rather than
 * presenting a flat list where "Remote OK" looks like a company.
 */

/** Display order: the most trustworthy provenance first. */
const GROUPS: { kinds: SourceKind[]; label: string; blurb: string }[] = [
  {
    kinds: ['employer_ats', 'jsonld_page'],
    label: 'Employer boards',
    blurb:
      'The employer’s own ATS or career page. Highest provenance — their description, their application URL.',
  },
  {
    kinds: ['aggregate_api', 'rss', 'json_feed'],
    label: 'Remote boards',
    blurb:
      'Board-wide feeds carrying many employers. When the employer’s own posting turns up, it takes over.',
  },
  {
    kinds: ['discovery'],
    label: 'Discovery sources',
    blurb:
      'No permitted automatic feed. JobOS opens their search; paste a job URL back and it resolves the employer posting.',
  },
  {
    kinds: ['manual_import'],
    label: 'Manual sources',
    blurb: 'Jobs you imported by URL or through a structured import.',
  },
];

interface EditorState {
  id?: number;
  name: string;
  provider: string;
  sourceKind: SourceKind;
  identifier: string;
  enabled: boolean;
  notes: string;
}

const EMPTY_EDITOR: EditorState = {
  name: '',
  provider: 'ashby',
  sourceKind: 'employer_ats',
  identifier: '',
  enabled: true,
  notes: '',
};

export function SourcesScreen() {
  const { toast, refreshData, dataVersion } = useApp();
  const sources = useQuery('sources:list', undefined, { deps: [dataVersion] });
  const providers = useQuery('sources:providers', undefined, { deps: [] });

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [testResult, setTestResult] = useState<SourceTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scanningId, setScanningId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [onlyFailing, setOnlyFailing] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importing, setImporting] = useState(false);

  const list = useMemo(() => sources.data ?? [], [sources.data]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return list.filter((source) => {
      if (onlyFailing && !source.lastError) return false;
      if (!query) return true;
      return (
        source.name.toLowerCase().includes(query) ||
        source.identifier.toLowerCase().includes(query) ||
        source.provider.toLowerCase().includes(query)
      );
    });
  }, [list, search, onlyFailing]);

  const failing = list.filter((s) => s.lastError).length;

  const save = async (): Promise<void> => {
    if (!editor) return;
    setSaving(true);
    try {
      await invoke('sources:save', {
        ...(editor.id !== undefined ? { id: editor.id } : {}),
        name: editor.name.trim(),
        provider: editor.provider as never,
        sourceKind: editor.sourceKind,
        identifier: editor.identifier.trim(),
        enabled: editor.enabled,
        notes: editor.notes.trim() || null,
      });
      toast(editor.id ? 'Source updated' : 'Source added', 'success');
      setEditor(null);
      setTestResult(null);
      sources.refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save the source', 'danger');
    } finally {
      setSaving(false);
    }
  };

  /** Paste a careers URL and let JobOS work out the provider and slug. */
  const detectFromUrl = async (url: string): Promise<void> => {
    if (!editor || !/^https?:\/\//i.test(url)) return;
    try {
      const parsed = await invoke('sources:parseUrl', { url });
      if (parsed) {
        setEditor({
          ...editor,
          provider: parsed.provider,
          identifier: parsed.identifier,
          sourceKind: parsed.sourceKind as SourceKind,
        });
        toast(`Recognised a ${parsed.provider} board`, 'success');
      } else {
        // Not a known ATS — a career page can still be read via JSON-LD.
        setEditor({
          ...editor,
          provider: 'generic_jsonld',
          sourceKind: 'jsonld_page',
          identifier: url,
        });
        toast('Not a known ATS — will try schema.org JobPosting markup', 'info');
      }
    } catch {
      toast('Could not read that URL', 'danger');
    }
  };

  return (
    <ScreenLayout
      title="Sources"
      subtitle={`${list.length} configured${failing > 0 ? ` · ${failing} failing` : ''}`}
      actions={
        <>
          <Button size="sm" onClick={() => setImportOpen(true)}>
            Import job URL
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              try {
                const result = await invoke('sources:importFile');
                if (result) {
                  toast(
                    `Imported ${result.added} sources (${result.skipped} already present)`,
                    'success',
                  );
                  sources.refetch();
                }
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Import failed', 'danger');
              }
            }}
          >
            Import registry
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditor({ ...EMPTY_EDITOR });
              setTestResult(null);
            }}
          >
            Add source
          </Button>
        </>
      }
      toolbar={
        <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
          <div style={{ maxWidth: 300, flex: 1 }}>
            <TextInput
              value={search}
              onChange={setSearch}
              placeholder="Filter sources…"
              ariaLabel="Filter sources"
            />
          </div>
          <Checkbox
            checked={onlyFailing}
            onChange={setOnlyFailing}
            label={`Only failing${failing > 0 ? ` (${failing})` : ''}`}
          />
        </div>
      }
    >
      <Page width={1100}>
        {sources.loading && list.length === 0 ? (
          <LoadingBlock />
        ) : sources.error ? (
          <ErrorBlock message={sources.error} onRetry={sources.refetch} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
            {GROUPS.map((group) => {
              const items = filtered.filter((s) => group.kinds.includes(s.sourceKind));
              if (items.length === 0) return null;

              return (
                <section key={group.label}>
                  <div style={{ marginBottom: 'var(--space-2)' }}>
                    <h2
                      style={{
                        fontSize: 'var(--text-xs)',
                        fontWeight: 600,
                        letterSpacing: 0.6,
                        textTransform: 'uppercase',
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      {group.label} <span style={{ opacity: 0.6 }}>({items.length})</span>
                    </h2>
                    <div
                      style={{
                        fontSize: 'var(--text-2xs)',
                        color: 'var(--text-tertiary)',
                        marginTop: 2,
                        maxWidth: 720,
                        lineHeight: 1.5,
                      }}
                    >
                      {group.blurb}
                    </div>
                  </div>

                  <Card padding="0">
                    {items.map((source, index) => (
                      <SourceRow
                        key={source.id}
                        source={source}
                        isFirst={index === 0}
                        scanning={scanningId === source.id}
                        onEdit={() => {
                          setEditor({
                            id: source.id,
                            name: source.name,
                            provider: source.provider,
                            sourceKind: source.sourceKind,
                            identifier: source.identifier,
                            enabled: source.enabled,
                            notes: source.notes ?? '',
                          });
                          setTestResult(null);
                        }}
                        onToggle={async () => {
                          await invoke('sources:setEnabled', {
                            id: source.id,
                            enabled: !source.enabled,
                          });
                          sources.refetch();
                        }}
                        onScan={async () => {
                          setScanningId(source.id);
                          try {
                            const summary = await invoke('sources:scanOne', { id: source.id });
                            const result = summary.results[0];
                            if (result?.ok) {
                              toast(
                                `${source.name}: ${result.fetched} jobs (${result.added} new, ${result.promotions} promoted)`,
                                'success',
                              );
                            } else {
                              toast(`${source.name}: ${result?.error ?? 'scan failed'}`, 'danger');
                            }
                            sources.refetch();
                            refreshData();
                          } catch (err) {
                            toast(err instanceof Error ? err.message : 'Scan failed', 'danger');
                          } finally {
                            setScanningId(null);
                          }
                        }}
                        onOpenSearch={async () => {
                          try {
                            await invoke('sources:openDiscovery', { id: source.identifier });
                          } catch (err) {
                            toast(err instanceof Error ? err.message : 'Could not open', 'danger');
                          }
                        }}
                        onDelete={async () => {
                          await invoke('sources:delete', { id: source.id });
                          toast(`Removed ${source.name}`, 'success');
                          sources.refetch();
                        }}
                      />
                    ))}
                  </Card>
                </section>
              );
            })}

            {filtered.length === 0 ? (
              <Card>
                <div
                  style={{
                    padding: 'var(--space-4)',
                    textAlign: 'center',
                    color: 'var(--text-tertiary)',
                    fontSize: 'var(--text-sm)',
                  }}
                >
                  {list.length === 0
                    ? 'No sources configured yet.'
                    : 'No sources match this filter.'}
                </div>
              </Card>
            ) : null}
          </div>
        )}
      </Page>

      {/* Add / edit */}
      <Modal
        open={editor !== null}
        onClose={() => {
          setEditor(null);
          setTestResult(null);
        }}
        title={editor?.id ? 'Edit source' : 'Add source'}
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setEditor(null);
                setTestResult(null);
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (!editor?.identifier.trim()) return;
                setTesting(true);
                setTestResult(null);
                try {
                  setTestResult(
                    await invoke('sources:test', {
                      provider: editor.provider,
                      identifier: editor.identifier.trim(),
                    }),
                  );
                } catch (err) {
                  setTestResult({
                    ok: false,
                    jobCount: 0,
                    sampleTitles: [],
                    error: err instanceof Error ? err.message : 'Test failed',
                    durationMs: 0,
                  });
                } finally {
                  setTesting(false);
                }
              }}
              loading={testing}
              disabled={!editor?.identifier.trim() || editor?.sourceKind === 'discovery'}
            >
              Test source
            </Button>
            <Button
              variant="primary"
              onClick={() => void save()}
              loading={saving}
              disabled={!editor?.name.trim() || !editor?.identifier.trim()}
            >
              Save
            </Button>
          </>
        }
      >
        {editor ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <Field
              label="Paste a careers URL"
              hint="JobOS recognises Ashby, Lever, Greenhouse, SmartRecruiters, Workable, and Recruitee, and falls back to reading schema.org markup."
            >
              <TextInput
                value=""
                onChange={(url) => void detectFromUrl(url)}
                placeholder="https://jobs.ashbyhq.com/acme"
                ariaLabel="Careers URL"
              />
            </Field>

            <Field label="Source name">
              <TextInput
                value={editor.name}
                onChange={(name) => setEditor({ ...editor, name })}
                placeholder="Acme Corp"
              />
            </Field>

            <Field label="Provider">
              <Select
                value={editor.provider}
                onChange={(provider) => {
                  const known = (providers.data ?? []).find((p) => p.id === provider);
                  setEditor({
                    ...editor,
                    provider,
                    sourceKind: (known?.sourceKind as SourceKind) ?? editor.sourceKind,
                  });
                  setTestResult(null);
                }}
                options={(providers.data ?? []).map((p) => ({ value: p.id, label: p.label }))}
                ariaLabel="Provider"
              />
            </Field>

            <Field
              label="Identifier"
              hint={(providers.data ?? []).find((p) => p.id === editor.provider)?.identifierHint}
            >
              <TextInput
                value={editor.identifier}
                onChange={(identifier) => {
                  setEditor({ ...editor, identifier });
                  setTestResult(null);
                }}
                placeholder="acme"
              />
            </Field>

            <Checkbox
              checked={editor.enabled}
              onChange={(enabled) => setEditor({ ...editor, enabled })}
              label="Include this source in scans"
            />

            {testResult ? (
              <Callout
                tone={
                  testResult.ok && testResult.jobCount > 0
                    ? 'success'
                    : testResult.ok
                      ? 'warning'
                      : 'danger'
                }
              >
                {testResult.ok ? (
                  testResult.jobCount > 0 ? (
                    <>
                      <div>
                        Found <strong>{testResult.jobCount}</strong> positions in{' '}
                        {testResult.durationMs}ms.
                      </div>
                      <div
                        style={{
                          marginTop: 6,
                          fontSize: 'var(--text-xs)',
                          color: 'var(--text-tertiary)',
                        }}
                      >
                        {testResult.sampleTitles.slice(0, 3).join(' · ')}
                      </div>
                    </>
                  ) : (
                    <>The source responded, but listed no open positions.</>
                  )
                ) : (
                  <>{testResult.error}</>
                )}
              </Callout>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Import a single job URL */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import a job by URL"
        footer={
          <>
            <Button variant="ghost" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={importing}
              disabled={!/^https?:\/\//i.test(importUrl.trim())}
              onClick={async () => {
                setImporting(true);
                try {
                  const result = await invoke('sources:importJobUrl', { url: importUrl.trim() });
                  toast(result.note, result.resolved ? 'success' : 'info');
                  setImportOpen(false);
                  setImportUrl('');
                  refreshData();
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Import failed', 'danger');
                } finally {
                  setImporting(false);
                }
              }}
            >
              Import
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <Field
            label="Job URL"
            hint="From LinkedIn, Wellfound, a discovery board, or anywhere else. JobOS reads the page and tries to resolve the employer’s own posting."
          >
            <TextInput
              value={importUrl}
              onChange={setImportUrl}
              placeholder="https://…"
              autoFocus
              ariaLabel="Job URL"
            />
          </Field>
          <Callout tone="info">
            JobOS never signs in anywhere or scrapes a search. It reads the single page you give it,
            and where that page names the employer’s own application URL, that becomes the canonical
            record.
          </Callout>
        </div>
      </Modal>
    </ScreenLayout>
  );
}

function SourceRow({
  source,
  isFirst,
  scanning,
  onEdit,
  onToggle,
  onScan,
  onOpenSearch,
  onDelete,
}: {
  source: SourceConfig;
  isFirst: boolean;
  scanning: boolean;
  onEdit: () => void;
  onToggle: () => Promise<void>;
  onScan: () => Promise<void>;
  onOpenSearch: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isDiscovery = source.sourceKind === 'discovery';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-3)',
        padding: 'var(--space-3) var(--space-4)',
        borderTop: isFirst ? 'none' : '1px solid var(--border-subtle)',
        opacity: source.enabled ? 1 : 0.55,
      }}
    >
      <Checkbox checked={source.enabled} onChange={() => void onToggle()} label="" />

      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}
        >
          <span style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>{source.name}</span>
          <Badge tone="neutral">{source.provider}</Badge>
          <Badge tone="neutral" title={SOURCE_KIND_LABELS[source.sourceKind]}>
            {SOURCE_KIND_LABELS[source.sourceKind]}
          </Badge>
          <Badge
            tone={source.priority >= 90 ? 'success' : source.priority >= 70 ? 'accent' : 'neutral'}
            mono
            title="Provenance priority — higher wins when sources conflict"
          >
            P{source.priority}
          </Badge>
          {source.requiresApiKey ? <Badge tone="warning">needs API key</Badge> : null}
          {source.minScanIntervalMinutes ? (
            <Badge tone="info" title="Publisher-mandated minimum interval">
              ≥{Math.round(source.minScanIntervalMinutes / 60)}h
            </Badge>
          ) : null}
        </div>

        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginTop: 2 }}>
          <code style={{ fontFamily: 'var(--font-mono)' }}>{source.identifier.slice(0, 70)}</code>
          {isDiscovery
            ? ' · no automatic scan'
            : source.lastSuccessAt
              ? ` · last ok ${formatRelativeDate(source.lastSuccessAt)}`
              : ' · never scanned'}
          {source.lastJobCount !== null && !isDiscovery ? ` · ${source.lastJobCount} jobs` : ''}
        </div>

        {source.attribution ? (
          <div style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)', marginTop: 3 }}>
            {source.attribution.text}
          </div>
        ) : null}

        {source.notes && isDiscovery ? (
          <div
            style={{
              fontSize: 'var(--text-2xs)',
              color: 'var(--text-tertiary)',
              marginTop: 3,
              maxWidth: 640,
              lineHeight: 1.5,
              fontStyle: 'italic',
            }}
          >
            {source.notes}
          </div>
        ) : null}

        {source.lastError ? (
          <div
            style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)', marginTop: 3 }}
            title={source.lastError}
          >
            {source.lastError.slice(0, 140)}
          </div>
        ) : null}
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
        {isDiscovery ? (
          <Button size="sm" variant="ghost" onClick={() => void onOpenSearch()}>
            Open search
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => void onScan()} loading={scanning}>
            Scan
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onEdit}>
          Edit
        </Button>
        {confirmDelete ? (
          <>
            <Button size="sm" variant="danger" onClick={() => void onDelete()}>
              Confirm
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfirmDelete(true)}
            title="Remove this source and its jobs"
          >
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}
