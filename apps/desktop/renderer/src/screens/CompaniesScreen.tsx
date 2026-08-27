import { useMemo, useState } from 'react';
import type { AtsProvider, CompanySource, SourceTestResult } from '@jobos/shared';
import { formatRelativeDate } from '@jobos/shared';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  EmptyState,
  Field,
  Modal,
  Select,
  TextInput,
} from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

const PROVIDERS: { value: AtsProvider; label: string; hint: string }[] = [
  { value: 'ashby', label: 'Ashby', hint: 'Board slug from jobs.ashbyhq.com/<slug>' },
  { value: 'lever', label: 'Lever', hint: 'Board slug from jobs.lever.co/<slug>' },
  {
    value: 'greenhouse',
    label: 'Greenhouse',
    hint: 'Board token from boards.greenhouse.io/<token>',
  },
  {
    value: 'smartrecruiters',
    label: 'SmartRecruiters',
    hint: 'Company id from careers.smartrecruiters.com/<id>',
  },
  { value: 'workable', label: 'Workable', hint: 'Account slug from apply.workable.com/<slug>' },
  { value: 'recruitee', label: 'Recruitee', hint: 'Subdomain from <slug>.recruitee.com' },
  { value: 'custom_json', label: 'Custom JSON feed', hint: 'Full URL of a public JSON job feed' },
];

interface EditorState {
  id?: number;
  name: string;
  provider: AtsProvider;
  identifier: string;
  industry: string;
  notes: string;
  enabled: boolean;
}

const EMPTY_EDITOR: EditorState = {
  name: '',
  provider: 'ashby',
  identifier: '',
  industry: '',
  notes: '',
  enabled: true,
};

export function CompaniesScreen() {
  const { toast, refreshData, dataVersion } = useApp();
  const companies = useQuery('companies:list', undefined, { deps: [dataVersion] });

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [testResult, setTestResult] = useState<SourceTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scanningId, setScanningId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [onlyFailing, setOnlyFailing] = useState(false);

  const list = useMemo(() => companies.data ?? [], [companies.data]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return list.filter((company) => {
      if (onlyFailing && !company.lastError) return false;
      if (!query) return true;
      return (
        company.name.toLowerCase().includes(query) ||
        company.identifier.toLowerCase().includes(query) ||
        (company.industry ?? '').toLowerCase().includes(query)
      );
    });
  }, [list, search, onlyFailing]);

  const failing = list.filter((c) => c.lastError).length;

  const save = async (): Promise<void> => {
    if (!editor) return;
    setSaving(true);
    try {
      await invoke('companies:save', {
        ...(editor.id !== undefined ? { id: editor.id } : {}),
        name: editor.name.trim(),
        provider: editor.provider,
        identifier: editor.identifier.trim(),
        industry: editor.industry.trim() || null,
        notes: editor.notes.trim() || null,
        enabled: editor.enabled,
      });
      toast(editor.id ? 'Company updated' : 'Company added', 'success');
      setEditor(null);
      setTestResult(null);
      companies.refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save the company', 'danger');
    } finally {
      setSaving(false);
    }
  };

  const test = async (): Promise<void> => {
    if (!editor?.identifier.trim()) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await invoke('companies:test', {
        provider: editor.provider,
        identifier: editor.identifier.trim(),
      });
      setTestResult(result);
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
  };

  return (
    <ScreenLayout
      title="Companies"
      subtitle={`${list.length} source${list.length === 1 ? '' : 's'}${failing > 0 ? ` · ${failing} failing` : ''}`}
      actions={
        <>
          <Button
            size="sm"
            onClick={async () => {
              try {
                const result = await invoke('companies:importFile');
                if (result) {
                  toast(
                    `Imported ${result.added} companies (${result.skipped} already present)`,
                    'success',
                  );
                  companies.refetch();
                }
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Import failed', 'danger');
              }
            }}
          >
            Import
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              const result = await invoke('companies:export');
              if (result) toast('Registry exported', 'success');
            }}
          >
            Export
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditor({ ...EMPTY_EDITOR });
              setTestResult(null);
            }}
          >
            Add company
          </Button>
        </>
      }
      toolbar={
        <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
          <div style={{ maxWidth: 300, flex: 1 }}>
            <TextInput
              value={search}
              onChange={setSearch}
              placeholder="Filter companies…"
              ariaLabel="Filter companies"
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
      <Page width={1080}>
        {companies.loading && list.length === 0 ? (
          <LoadingBlock />
        ) : companies.error ? (
          <ErrorBlock message={companies.error} onRetry={companies.refetch} />
        ) : list.length === 0 ? (
          <EmptyState
            title="No company sources yet"
            description="Add a company's public job board, or load the starter registry of verified boards."
            action={
              <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                <Button
                  variant="primary"
                  onClick={async () => {
                    const result = await invoke('onboarding:loadStarterRegistry');
                    toast(`Loaded ${result.added} companies`, 'success');
                    companies.refetch();
                  }}
                >
                  Load starter registry
                </Button>
                <Button onClick={() => setEditor({ ...EMPTY_EDITOR })}>Add manually</Button>
              </div>
            }
          />
        ) : (
          <Card padding="0">
            {filtered.length === 0 ? (
              <div
                style={{
                  padding: 'var(--space-6)',
                  textAlign: 'center',
                  color: 'var(--text-tertiary)',
                  fontSize: 'var(--text-sm)',
                }}
              >
                No companies match this filter.
              </div>
            ) : (
              filtered.map((company, index) => (
                <CompanyRow
                  key={company.id}
                  company={company}
                  isFirst={index === 0}
                  scanning={scanningId === company.id}
                  onEdit={() => {
                    setEditor({
                      id: company.id,
                      name: company.name,
                      provider: company.provider,
                      identifier: company.identifier,
                      industry: company.industry ?? '',
                      notes: company.notes ?? '',
                      enabled: company.enabled,
                    });
                    setTestResult(null);
                  }}
                  onToggle={async () => {
                    await invoke('companies:setEnabled', {
                      id: company.id,
                      enabled: !company.enabled,
                    });
                    companies.refetch();
                  }}
                  onScan={async () => {
                    setScanningId(company.id);
                    try {
                      const summary = await invoke('companies:scanOne', { id: company.id });
                      const result = summary.results[0];
                      if (result?.ok) {
                        toast(
                          `${company.name}: ${result.fetched} jobs (${result.added} new)`,
                          'success',
                        );
                      } else {
                        toast(`${company.name}: ${result?.error ?? 'scan failed'}`, 'danger');
                      }
                      companies.refetch();
                      refreshData();
                    } catch (err) {
                      toast(err instanceof Error ? err.message : 'Scan failed', 'danger');
                    } finally {
                      setScanningId(null);
                    }
                  }}
                  onDelete={async () => {
                    await invoke('companies:delete', { id: company.id });
                    toast(`Removed ${company.name}`, 'success');
                    companies.refetch();
                  }}
                />
              ))
            )}
          </Card>
        )}
      </Page>

      <Modal
        open={editor !== null}
        onClose={() => {
          setEditor(null);
          setTestResult(null);
        }}
        title={editor?.id ? 'Edit company' : 'Add company'}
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
              onClick={() => void test()}
              loading={testing}
              disabled={!editor?.identifier.trim()}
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
            <Field label="Company name">
              <TextInput
                value={editor.name}
                onChange={(name) => setEditor({ ...editor, name })}
                placeholder="Acme Corp"
                autoFocus
              />
            </Field>

            <Field label="Job board provider">
              <Select
                value={editor.provider}
                onChange={(provider) => {
                  setEditor({ ...editor, provider });
                  setTestResult(null);
                }}
                options={PROVIDERS.map((p) => ({ value: p.value, label: p.label }))}
                ariaLabel="Provider"
              />
            </Field>

            <Field
              label="Identifier"
              hint={PROVIDERS.find((p) => p.value === editor.provider)?.hint}
            >
              <TextInput
                value={editor.identifier}
                onChange={(identifier) => {
                  setEditor({ ...editor, identifier });
                  setTestResult(null);
                }}
                placeholder={
                  editor.provider === 'custom_json' ? 'https://example.com/jobs.json' : 'acme'
                }
              />
            </Field>

            <Field label="Industry (optional)">
              <TextInput
                value={editor.industry}
                onChange={(industry) => setEditor({ ...editor, industry })}
                placeholder="Fintech"
              />
            </Field>

            <Checkbox
              checked={editor.enabled}
              onChange={(enabled) => setEditor({ ...editor, enabled })}
              label="Include this company in scans"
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
                        Found <strong>{testResult.jobCount}</strong> open positions in{' '}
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
                    <>The board responded, but has no open positions right now.</>
                  )
                ) : (
                  <>{testResult.error}</>
                )}
              </Callout>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </ScreenLayout>
  );
}

function CompanyRow({
  company,
  isFirst,
  scanning,
  onEdit,
  onToggle,
  onScan,
  onDelete,
}: {
  company: CompanySource;
  isFirst: boolean;
  scanning: boolean;
  onEdit: () => void;
  onToggle: () => Promise<void>;
  onScan: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--space-3)',
        padding: 'var(--space-3) var(--space-4)',
        borderTop: isFirst ? 'none' : '1px solid var(--border-subtle)',
        opacity: company.enabled ? 1 : 0.55,
      }}
    >
      <Checkbox checked={company.enabled} onChange={() => void onToggle()} label="" />

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <span style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>{company.name}</span>
          <Badge tone="neutral">{company.provider}</Badge>
          {company.industry ? (
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
              {company.industry}
            </span>
          ) : null}
        </div>
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginTop: 2 }}>
          <code style={{ fontFamily: 'var(--font-mono)' }}>{company.identifier}</code>
          {company.lastSuccessAt
            ? ` · last ok ${formatRelativeDate(company.lastSuccessAt)}`
            : ' · never scanned'}
          {company.lastJobCount !== null ? ` · ${company.lastJobCount} jobs` : ''}
        </div>
        {company.lastError ? (
          <div
            style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)', marginTop: 3 }}
            title={company.lastError}
          >
            {company.lastError.slice(0, 120)}
          </div>
        ) : null}
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-1)' }}>
        <Button size="sm" variant="ghost" onClick={() => void onScan()} loading={scanning}>
          Scan
        </Button>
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
