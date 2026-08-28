import { useState } from 'react';
import type { RemotePreference, ScanInterval, ScoreDimension, SearchProfile } from '@jobos/shared';
import {
  DEFAULT_SCORE_WEIGHTS,
  ROLE_FAMILY_LABELS,
  SCAN_INTERVAL_LABELS,
  SCORE_DIMENSION_LABELS,
  type RoleFamily,
} from '@jobos/shared';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  ChipGroup,
  Field,
  SectionTitle,
  Select,
  TextInput,
} from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

const SCAN_INTERVALS: ScanInterval[] = [
  'manual',
  'hourly',
  'every_3_hours',
  'every_6_hours',
  'daily',
];

const REMOTE_PREFERENCES: { value: RemotePreference; label: string }[] = [
  { value: 'remote_only', label: 'Remote only' },
  { value: 'remote_preferred', label: 'Remote preferred' },
  { value: 'any', label: 'No preference' },
  { value: 'onsite_preferred', label: 'Onsite preferred' },
];

const TARGET_FAMILIES: RoleFamily[] = [
  'software_engineer',
  'backend_engineer',
  'fullstack_engineer',
  'product_engineer',
  'application_developer',
  'platform_engineer',
  'internal_tools_engineer',
  'ai_automation_engineer',
  'applied_ai_engineer',
  'automation_engineer',
  'integration_engineer',
  'implementation_engineer',
  'solutions_engineer',
  'business_systems_engineer',
  'enterprise_applications_engineer',
  'erp_engineer',
  'technical_project_manager',
  'technical_program_manager',
  'devops_engineer',
  'cloud_engineer',
  'systems_engineer',
  'frontend_engineer',
  'data_engineer',
];

export function SettingsScreen() {
  const { settings, updateSettings, toast, refreshData, dataVersion } = useApp();
  const profiles = useQuery('searchProfiles:list', undefined, { deps: [dataVersion] });
  const [savingProfile, setSavingProfile] = useState(false);

  if (!settings)
    return (
      <ScreenLayout title="Settings">
        <LoadingBlock />
      </ScreenLayout>
    );

  const profile = profiles.data?.[0] ?? null;

  const saveProfile = async (patch: Partial<SearchProfile>): Promise<void> => {
    setSavingProfile(true);
    try {
      // Spread order matters: the existing profile first, then the patch, so a
      // partial update never drops the fields it did not touch.
      await invoke('searchProfiles:save', {
        ...(profile ?? {}),
        ...patch,
        ...(profile ? { id: profile.id } : {}),
        name: profile?.name ?? 'Default',
      } as never);
      profiles.refetch();
      refreshData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save', 'danger');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <ScreenLayout title="Settings" subtitle="Everything is stored locally on this machine">
      <Page width={860}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
          {/* Scanning */}
          <section>
            <SectionTitle>Scanning</SectionTitle>
            <Card>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
                <Field
                  label="Automatic scan interval"
                  hint="Scans run only while JobOS is open — there is no server doing this in the background."
                >
                  <Select
                    value={settings.scanInterval as ScanInterval}
                    onChange={(scanInterval) => void updateSettings({ scanInterval })}
                    options={SCAN_INTERVALS.map((v) => ({
                      value: v,
                      label: SCAN_INTERVAL_LABELS[v],
                    }))}
                    ariaLabel="Scan interval"
                  />
                </Field>

                <Checkbox
                  checked={settings.scanOnStartup}
                  onChange={(scanOnStartup) => void updateSettings({ scanOnStartup })}
                  label="Scan when JobOS starts"
                />

                <Field
                  label="Requests per minute, per host"
                  hint="Lower is politer to employer job boards. 30 is a good default."
                >
                  <TextInput
                    type="number"
                    value={String(settings.requestsPerMinute)}
                    onChange={(raw) => {
                      const value = Number.parseInt(raw, 10);
                      if (Number.isFinite(value) && value >= 1 && value <= 600) {
                        void updateSettings({ requestsPerMinute: value });
                      }
                    }}
                    ariaLabel="Requests per minute"
                  />
                </Field>
              </div>
            </Card>
          </section>

          {/* Search targeting */}
          <section>
            <SectionTitle>What you are looking for</SectionTitle>
            <Card>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
                <Field label="Work arrangement">
                  <Select
                    value={profile?.remotePreference ?? 'remote_preferred'}
                    onChange={(remotePreference) => void saveProfile({ remotePreference })}
                    options={REMOTE_PREFERENCES}
                    disabled={savingProfile}
                    ariaLabel="Remote preference"
                  />
                </Field>

                <Checkbox
                  checked={profile?.includeRemoteUs ?? true}
                  onChange={(includeRemoteUs) => void saveProfile({ includeRemoteUs })}
                  label="Include US-wide remote roles"
                />

                <div>
                  <div
                    style={{
                      fontSize: 'var(--text-xs)',
                      fontWeight: 500,
                      color: 'var(--text-secondary)',
                      marginBottom: 6,
                    }}
                  >
                    Target role families
                  </div>
                  <ChipGroup
                    options={TARGET_FAMILIES.map((family) => ({
                      value: family,
                      label: ROLE_FAMILY_LABELS[family],
                    }))}
                    selected={(profile?.roleFamilies ?? []) as RoleFamily[]}
                    onToggle={(family) => {
                      const current = (profile?.roleFamilies ?? []) as RoleFamily[];
                      void saveProfile({
                        roleFamilies: current.includes(family)
                          ? current.filter((f) => f !== family)
                          : [...current, family],
                      });
                    }}
                  />
                  <div
                    style={{
                      fontSize: 'var(--text-2xs)',
                      color: 'var(--text-tertiary)',
                      marginTop: 6,
                    }}
                  >
                    Selecting none means every technology role family is considered.
                  </div>
                </div>

                <div>
                  <div
                    style={{
                      fontSize: 'var(--text-xs)',
                      fontWeight: 500,
                      color: 'var(--text-secondary)',
                      marginBottom: 6,
                    }}
                  >
                    Target metros ({(profile?.metroIds ?? []).length} of{' '}
                    {settings.metroAreas.length})
                  </div>
                  <ChipGroup
                    options={settings.metroAreas.map((metro) => ({
                      value: metro.id,
                      label: `${metro.name}, ${metro.stateCode}`,
                    }))}
                    selected={profile?.metroIds ?? []}
                    onToggle={(metroId) => {
                      const current = profile?.metroIds ?? [];
                      void saveProfile({
                        metroIds: current.includes(metroId)
                          ? current.filter((m) => m !== metroId)
                          : [...current, metroId],
                      });
                    }}
                  />
                  <div
                    style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}
                  >
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void saveProfile({ metroIds: settings.metroAreas.map((m) => m.id) })
                      }
                    >
                      Select all
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void saveProfile({ metroIds: [] })}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          </section>

          {/* Compensation */}
          <section>
            <SectionTitle>Compensation</SectionTitle>
            <Card>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: 'var(--space-4)',
                }}
              >
                <Field label="Minimum salary" hint="Jobs below this are penalised, never hidden.">
                  <TextInput
                    type="number"
                    value={
                      profile?.minSalary === null || profile?.minSalary === undefined
                        ? ''
                        : String(profile.minSalary)
                    }
                    onChange={(raw) => {
                      const value = Number.parseInt(raw, 10);
                      void saveProfile({ minSalary: Number.isFinite(value) ? value : null });
                    }}
                    ariaLabel="Minimum salary"
                  />
                </Field>
                <Field label="Target salary" hint="Meeting this scores full compensation points.">
                  <TextInput
                    type="number"
                    value={
                      profile?.preferredSalary === null || profile?.preferredSalary === undefined
                        ? ''
                        : String(profile.preferredSalary)
                    }
                    onChange={(raw) => {
                      const value = Number.parseInt(raw, 10);
                      void saveProfile({ preferredSalary: Number.isFinite(value) ? value : null });
                    }}
                    ariaLabel="Target salary"
                  />
                </Field>
              </div>
              <div style={{ marginTop: 'var(--space-3)' }}>
                <Checkbox
                  checked={profile?.ignoreUnknownSalary ?? true}
                  onChange={(ignoreUnknownSalary) => void saveProfile({ ignoreUnknownSalary })}
                  label="Do not penalise jobs that publish no salary"
                />
              </div>
            </Card>
          </section>

          {/* Weights */}
          <section>
            <SectionTitle
              action={
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await updateSettings({ scoreWeights: DEFAULT_SCORE_WEIGHTS });
                    toast('Weights reset and jobs re-scored', 'success');
                  }}
                >
                  Reset to defaults
                </Button>
              }
            >
              Scoring weights
            </SectionTitle>
            <Card>
              <Callout tone="info">
                Changing a weight immediately re-scores every stored job. The total need not be 100
                — scores are normalised across whichever dimensions a posting actually exercises.
              </Callout>
              <div
                style={{
                  marginTop: 'var(--space-4)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-2)',
                }}
              >
                {(Object.keys(settings.scoreWeights) as ScoreDimension[]).map((dimension) => (
                  <div
                    key={dimension}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 170px 44px',
                      gap: 'var(--space-3)',
                      alignItems: 'center',
                    }}
                  >
                    <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                      {SCORE_DIMENSION_LABELS[dimension]}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      value={settings.scoreWeights[dimension]}
                      aria-label={SCORE_DIMENSION_LABELS[dimension]}
                      onChange={(e) =>
                        void updateSettings({
                          scoreWeights: {
                            ...settings.scoreWeights,
                            [dimension]: Number(e.target.value),
                          },
                        })
                      }
                      style={{ accentColor: 'var(--accent)', width: '100%' }}
                    />
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 'var(--text-xs)',
                        textAlign: 'right',
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      {settings.scoreWeights[dimension]}
                    </span>
                  </div>
                ))}
              </div>
              <div
                style={{
                  marginTop: 'var(--space-3)',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--text-tertiary)',
                }}
              >
                Total: {Object.values(settings.scoreWeights).reduce((a, b) => a + b, 0)}
              </div>
            </Card>
          </section>

          {/* Appearance & AI */}
          <section>
            <SectionTitle>Appearance</SectionTitle>
            <Card>
              <Field label="Theme">
                <Select
                  value={settings.theme}
                  onChange={(theme) => void updateSettings({ theme })}
                  options={[
                    { value: 'system' as const, label: 'Match system' },
                    { value: 'dark' as const, label: 'Dark' },
                    { value: 'light' as const, label: 'Light' },
                  ]}
                  ariaLabel="Theme"
                />
              </Field>
            </Card>
          </section>

          <section>
            <SectionTitle>Optional local AI</SectionTitle>
            <Card>
              <Callout tone="info">
                JobOS is fully functional without any AI. Matching is deterministic and runs
                entirely offline. A local Ollama install can add optional analysis; nothing is ever
                sent to a remote provider.
              </Callout>
              <div
                style={{
                  marginTop: 'var(--space-4)',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                  gap: 'var(--space-4)',
                }}
              >
                <Field label="Provider">
                  <Select
                    value={settings.aiProvider}
                    onChange={(aiProvider) => void updateSettings({ aiProvider })}
                    options={[
                      { value: 'none' as const, label: 'None' },
                      { value: 'ollama' as const, label: 'Ollama (local)' },
                    ]}
                    ariaLabel="AI provider"
                  />
                </Field>
                {settings.aiProvider === 'ollama' ? (
                  <>
                    <Field label="Base URL" hint="Must be a loopback address.">
                      <TextInput
                        value={settings.aiBaseUrl}
                        onChange={(aiBaseUrl) => void updateSettings({ aiBaseUrl })}
                      />
                    </Field>
                    <Field label="Model">
                      <TextInput
                        value={settings.aiModel}
                        onChange={(aiModel) => void updateSettings({ aiModel })}
                      />
                    </Field>
                  </>
                ) : null}
              </div>
            </Card>
          </section>

          <section>
            <SectionTitle>Federal jobs (USAJOBS)</SectionTitle>
            <Card>
              <UsaJobsCredentials />
            </Card>
          </section>

          {/* Data */}
          <section>
            <SectionTitle>Your data</SectionTitle>
            <Card>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                <Button
                  onClick={async () => {
                    const result = await invoke('export:database');
                    if (result) toast('Database backed up', 'success');
                  }}
                >
                  Back up database
                </Button>
                <Button
                  onClick={async () => {
                    const result = await invoke('export:json');
                    if (result) toast('Exported everything to JSON', 'success');
                  }}
                >
                  Export JSON
                </Button>
                <Button
                  onClick={async () => {
                    const result = await invoke('export:jobsCsv');
                    if (result) toast(`Exported ${result.rows} jobs`, 'success');
                  }}
                >
                  Export jobs CSV
                </Button>
                <Button
                  onClick={async () => {
                    const result = await invoke('export:applicationsCsv');
                    if (result) toast(`Exported ${result.rows} applications`, 'success');
                  }}
                >
                  Export applications CSV
                </Button>
              </div>
              <div
                style={{
                  marginTop: 'var(--space-3)',
                  display: 'flex',
                  gap: 'var(--space-2)',
                  alignItems: 'center',
                }}
              >
                <Badge tone="success">No account</Badge>
                <Badge tone="success">No telemetry</Badge>
                <Badge tone="success">No cloud sync</Badge>
              </div>
            </Card>
          </section>
        </div>
      </Page>
    </ScreenLayout>
  );
}

/**
 * USAJOBS credentials.
 *
 * USAJOBS is the only source needing a key, and it is free. The key is written
 * straight to the OS keychain and never comes back across IPC — the form shows
 * whether one is configured, not what it is, so a compromised renderer has
 * nothing to read.
 */
function UsaJobsCredentials() {
  const { toast } = useApp();
  const status = useQuery('credentials:status', undefined, { deps: [] });

  const [apiKey, setApiKey] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);

  const configured = status.data?.usajobsConfigured ?? false;
  const showForm = editing || !configured;

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      await invoke('credentials:setUsaJobs', { apiKey: apiKey.trim(), email: email.trim() });
      toast('USAJOBS key saved and the source enabled', 'success');
      setApiKey('');
      setEmail('');
      setEditing(false);
      status.refetch();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save the key', 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      <Callout tone="info">
        USAJOBS is the official federal jobs API. A key is free from{' '}
        <a
          href="https://developer.usajobs.gov/apirequest/"
          onClick={(e) => {
            e.preventDefault();
            void invoke('jobs:openExternal', { url: 'https://developer.usajobs.gov/apirequest/' });
          }}
          style={{ color: 'var(--accent)' }}
        >
          developer.usajobs.gov
        </a>{' '}
        and arrives by email. JobOS works fully without one — this only adds federal postings.
      </Callout>

      {configured && !editing ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
          <Badge tone="success">Configured</Badge>
          <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
            {status.data?.usajobsEmail}
          </span>
          <div style={{ flex: 1 }} />
          <Button size="sm" onClick={() => setEditing(true)}>
            Replace key
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await invoke('credentials:setUsaJobs', null);
              toast('USAJOBS key removed and the source disabled', 'success');
              status.refetch();
            }}
          >
            Remove
          </Button>
        </div>
      ) : null}

      {showForm ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: 'var(--space-4)',
          }}
        >
          <Field label="API key">
            <TextInput
              value={apiKey}
              onChange={setApiKey}
              type="text"
              placeholder="Paste the key from your email"
              ariaLabel="USAJOBS API key"
            />
          </Field>
          <Field
            label="Registered email"
            hint="USAJOBS authenticates by matching this to the address the key was issued to."
          >
            <TextInput
              value={email}
              onChange={setEmail}
              type="email"
              placeholder="you@example.com"
              ariaLabel="USAJOBS registered email"
            />
          </Field>
        </div>
      ) : null}

      {showForm ? (
        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
          <Button
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!apiKey.trim() || !email.trim()}
            onClick={() => void save()}
          >
            Save key
          </Button>
          {editing ? (
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          ) : null}
        </div>
      ) : null}

      {/*
        Stated plainly rather than implied: on a machine with no keyring the key
        is stored in a 0600 file, and the user deserves to know which it is.
      */}
      {status.data ? (
        <div
          style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)', lineHeight: 1.6 }}
        >
          {status.data.encryptionAvailable
            ? 'Stored encrypted in your operating system’s keychain.'
            : 'This system offers no keychain, so the key is stored in a private (0600) file in the app’s data folder.'}{' '}
          It is never sent anywhere except to USAJOBS, and never included in exports.
        </div>
      ) : null}
    </div>
  );
}
