import { useState } from 'react';
import type { CandidateDossier, RemotePreference, ResumeVariant } from '@jobos/shared';
import {
  RESUME_VARIANTS,
  RESUME_VARIANT_LABELS,
  ROLE_FAMILY_LABELS,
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
  Select,
  Spinner,
  TextInput,
} from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';

type Step = 'welcome' | 'resume' | 'review' | 'targets' | 'sources' | 'scan';

const STEPS: { id: Step; label: string }[] = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'resume', label: 'Resume' },
  { id: 'review', label: 'Review' },
  { id: 'targets', label: 'Targets' },
  { id: 'sources', label: 'Sources' },
  { id: 'scan', label: 'First scan' },
];

const SUGGESTED_FAMILIES: RoleFamily[] = [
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
  'systems_engineer',
];

/**
 * First-run setup.
 *
 * The review step is the important one: the parsed profile is shown back with
 * the degree and clearance flags editable, so nothing JobOS inferred goes into
 * scoring without the user seeing it first.
 */
export function OnboardingScreen({ onComplete }: { onComplete: () => void }) {
  const { toast, settings } = useApp();
  const [step, setStep] = useState<Step>('welcome');
  const [busy, setBusy] = useState(false);

  const [dossier, setDossier] = useState<CandidateDossier | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [variant, setVariant] = useState<ResumeVariant>('software_engineering');

  const [remotePreference, setRemotePreference] = useState<RemotePreference>('remote_preferred');
  const [families, setFamilies] = useState<RoleFamily[]>([]);
  const [metroIds, setMetroIds] = useState<string[]>(settings?.metroAreas.map((m) => m.id) ?? []);
  const [minSalary, setMinSalary] = useState('90000');
  const [preferredSalary, setPreferredSalary] = useState('130000');

  const [registryResult, setRegistryResult] = useState<{ added: number; skipped: number } | null>(
    null,
  );
  const [scanSummary, setScanSummary] = useState<{
    added: number;
    fetched: number;
    failed: number;
  } | null>(null);

  const stepIndex = STEPS.findIndex((s) => s.id === step);

  const importResume = async (): Promise<void> => {
    setBusy(true);
    try {
      const picked = await invoke('resume:pickFile');
      if (!picked) return;
      const result = await invoke('resume:import', { path: picked.path, variant });
      setDossier(result.dossier);
      // Warnings live on the parse result; surface the profile-level ones the
      // user most needs to act on.
      const notes: string[] = [];
      if (!result.dossier.profile.hasCompletedBachelors && result.dossier.education.length > 0) {
        notes.push('No completed degree was detected. Confirm below — JobOS will not claim one.');
      }
      if (result.dossier.profile.yearsExperience === null) {
        notes.push(
          'No explicit years-of-experience claim was found. Set it below to improve scoring.',
        );
      }
      setWarnings(notes);
      setStep('review');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not import that resume', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const saveTargets = async (): Promise<void> => {
    setBusy(true);
    try {
      await invoke('searchProfiles:save', {
        name: 'Default',
        enabled: true,
        metroIds,
        includeRemoteUs: true,
        remotePreference,
        roleFamilies: families,
        minSalary: Number.parseInt(minSalary, 10) || null,
        preferredSalary: Number.parseInt(preferredSalary, 10) || null,
        ignoreUnknownSalary: true,
        maxSeniority: 'senior',
        excludedTerms: [],
        excludedCompanies: [],
      });
      await invoke('settings:update', {
        minSalary: Number.parseInt(minSalary, 10) || null,
        preferredSalary: Number.parseInt(preferredSalary, 10) || null,
      });
      setStep('sources');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save your targets', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const loadRegistry = async (): Promise<void> => {
    setBusy(true);
    try {
      const result = await invoke('onboarding:loadStarterRegistry');
      setRegistryResult(result);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load the registry', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const runFirstScan = async (): Promise<void> => {
    setBusy(true);
    try {
      const summary = await invoke('scan:run', {});
      setScanSummary({
        added: summary.jobsAdded,
        fetched: summary.jobsFetched,
        failed: summary.sourcesFailed,
      });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Scan failed', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const finish = async (): Promise<void> => {
    await invoke('onboarding:complete');
    onComplete();
  };

  return (
    <div
      style={{
        height: '100vh',
        overflowY: 'auto',
        background: 'var(--bg-base)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: 'var(--space-10) var(--space-6)',
      }}
    >
      <div style={{ width: '100%', maxWidth: 640 }}>
        {/* Progress */}
        <div style={{ display: 'flex', gap: 5, marginBottom: 'var(--space-8)' }}>
          {STEPS.map((s, index) => (
            <div
              key={s.id}
              title={s.label}
              style={{
                flex: 1,
                height: 3,
                borderRadius: 'var(--radius-full)',
                background: index <= stepIndex ? 'var(--accent)' : 'var(--bg-raised)',
                transition: 'background var(--transition)',
              }}
            />
          ))}
        </div>

        {step === 'welcome' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
            <div>
              <h1
                style={{
                  fontSize: 'var(--text-3xl)',
                  fontWeight: 650,
                  letterSpacing: -0.8,
                  marginBottom: 'var(--space-2)',
                }}
              >
                JobOS
              </h1>
              <p
                style={{
                  fontSize: 'var(--text-md)',
                  color: 'var(--text-secondary)',
                  lineHeight: 1.6,
                }}
              >
                A local job-search assistant. It scans public employer job boards, scores every
                posting against your actual resume, and gives you a ranked queue to work through.
              </p>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Badge tone="success">No account</Badge>
              <Badge tone="success">No cloud</Badge>
              <Badge tone="success">No telemetry</Badge>
              <Badge tone="success">No subscription</Badge>
              <Badge tone="success">Works without AI</Badge>
            </div>

            <Callout tone="info" title="Everything stays on this machine">
              Your resume, profile, and application history are stored in a local SQLite file. JobOS
              only ever talks to public job boards to fetch postings.
            </Callout>

            <Button variant="primary" fullWidth onClick={() => setStep('resume')}>
              Get started
            </Button>
          </div>
        ) : null}

        {step === 'resume' ? (
          <StepCard
            title="Import your resume"
            description="JobOS parses it locally to build your candidate profile. Nothing is uploaded, and the file stays where it is."
          >
            <Field label="Which variant is this?" hint="You can add the other variants later.">
              <Select
                value={variant}
                onChange={setVariant}
                options={RESUME_VARIANTS.map((v) => ({
                  value: v,
                  label: RESUME_VARIANT_LABELS[v],
                }))}
                ariaLabel="Resume variant"
              />
            </Field>
            <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
              <Button variant="primary" loading={busy} onClick={() => void importResume()}>
                Choose file…
              </Button>
              <Button variant="ghost" onClick={() => setStep('targets')}>
                Skip for now
              </Button>
            </div>
            <div
              style={{
                marginTop: 'var(--space-3)',
                fontSize: 'var(--text-xs)',
                color: 'var(--text-tertiary)',
              }}
            >
              Supports PDF, TXT, and Markdown. Without a resume, jobs are still discovered but not
              scored.
            </div>
          </StepCard>
        ) : null}

        {step === 'review' && dossier ? (
          <StepCard
            title="Review what JobOS read"
            description="Correct anything wrong here. These facts drive your fit scores and any answers JobOS prepares."
          >
            {warnings.length > 0 ? (
              <Callout tone="warning" title="Worth checking">
                <ul style={{ margin: '4px 0 0', paddingLeft: 16, lineHeight: 1.7 }}>
                  {warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </Callout>
            ) : null}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 'var(--space-3)',
                marginTop: 'var(--space-4)',
              }}
            >
              <Field label="Name">
                <TextInput
                  value={dossier.profile.fullName}
                  onChange={(fullName) =>
                    setDossier({ ...dossier, profile: { ...dossier.profile, fullName } })
                  }
                />
              </Field>
              <Field label="Years of experience">
                <TextInput
                  type="number"
                  value={
                    dossier.profile.yearsExperience === null
                      ? ''
                      : String(dossier.profile.yearsExperience)
                  }
                  onChange={(raw) => {
                    const parsed = Number.parseFloat(raw);
                    setDossier({
                      ...dossier,
                      profile: {
                        ...dossier.profile,
                        yearsExperience: Number.isFinite(parsed) ? parsed : null,
                      },
                    });
                  }}
                />
              </Field>
            </div>

            <div
              style={{
                marginTop: 'var(--space-4)',
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--space-2)',
              }}
            >
              <Checkbox
                checked={dossier.profile.hasCompletedBachelors}
                onChange={(hasCompletedBachelors) =>
                  setDossier({ ...dossier, profile: { ...dossier.profile, hasCompletedBachelors } })
                }
                label="I have completed a bachelor's degree"
              />
              <Checkbox
                checked={dossier.profile.hasSecurityClearance}
                onChange={(hasSecurityClearance) =>
                  setDossier({ ...dossier, profile: { ...dossier.profile, hasSecurityClearance } })
                }
                label="I hold an active security clearance"
              />
              <Checkbox
                checked={dossier.profile.openToRelocation}
                onChange={(openToRelocation) =>
                  setDossier({ ...dossier, profile: { ...dossier.profile, openToRelocation } })
                }
                label="I am open to relocation"
              />
            </div>

            <div style={{ marginTop: 'var(--space-5)' }}>
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  marginBottom: 6,
                }}
              >
                Skills found ({dossier.skills.length})
              </div>
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 4,
                  maxHeight: 130,
                  overflowY: 'auto',
                }}
              >
                {dossier.skills.map((skill) => (
                  <Badge
                    key={skill.name}
                    tone={
                      skill.confidence === 'demonstrated'
                        ? 'success'
                        : skill.confidence === 'familiar'
                          ? 'accent'
                          : 'neutral'
                    }
                  >
                    {skill.name}
                  </Badge>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-5)' }}>
              <Button
                variant="primary"
                loading={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await invoke('candidate:updateProfile', {
                      fullName: dossier.profile.fullName,
                      yearsExperience: dossier.profile.yearsExperience,
                      hasCompletedBachelors: dossier.profile.hasCompletedBachelors,
                      hasSecurityClearance: dossier.profile.hasSecurityClearance,
                      openToRelocation: dossier.profile.openToRelocation,
                    });
                    setStep('targets');
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Could not save', 'danger');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Looks right
              </Button>
            </div>
          </StepCard>
        ) : null}

        {step === 'targets' ? (
          <StepCard
            title="What are you looking for?"
            description="This shapes scoring, not filtering — nothing is hidden, but well-matched roles rise to the top."
          >
            <Field label="Work arrangement">
              <Select
                value={remotePreference}
                onChange={setRemotePreference}
                options={[
                  { value: 'remote_only' as const, label: 'Remote only' },
                  { value: 'remote_preferred' as const, label: 'Remote preferred' },
                  { value: 'any' as const, label: 'No preference' },
                  { value: 'onsite_preferred' as const, label: 'Onsite preferred' },
                ]}
                ariaLabel="Work arrangement"
              />
            </Field>

            <div style={{ marginTop: 'var(--space-4)' }}>
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  marginBottom: 6,
                }}
              >
                Role families to target
              </div>
              <div style={{ maxHeight: 160, overflowY: 'auto' }}>
                <ChipGroup
                  options={SUGGESTED_FAMILIES.map((f) => ({
                    value: f,
                    label: ROLE_FAMILY_LABELS[f],
                  }))}
                  selected={families}
                  onToggle={(f) =>
                    setFamilies((c) => (c.includes(f) ? c.filter((x) => x !== f) : [...c, f]))
                  }
                />
              </div>
              <div
                style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)', marginTop: 5 }}
              >
                Leave all unselected to consider every technology role family.
              </div>
            </div>

            <div style={{ marginTop: 'var(--space-4)' }}>
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  fontWeight: 500,
                  color: 'var(--text-secondary)',
                  marginBottom: 6,
                }}
              >
                Relocation metros ({metroIds.length} selected)
              </div>
              <div style={{ maxHeight: 150, overflowY: 'auto' }}>
                <ChipGroup
                  options={(settings?.metroAreas ?? []).map((m) => ({
                    value: m.id,
                    label: `${m.name}, ${m.stateCode}`,
                  }))}
                  selected={metroIds}
                  onToggle={(id) =>
                    setMetroIds((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]))
                  }
                />
              </div>
              <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 6 }}>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setMetroIds((settings?.metroAreas ?? []).map((m) => m.id))}
                >
                  All
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setMetroIds([])}>
                  None
                </Button>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 'var(--space-3)',
                marginTop: 'var(--space-4)',
              }}
            >
              <Field label="Minimum salary" hint="Below this is penalised, not hidden.">
                <TextInput type="number" value={minSalary} onChange={setMinSalary} />
              </Field>
              <Field label="Target salary">
                <TextInput type="number" value={preferredSalary} onChange={setPreferredSalary} />
              </Field>
            </div>

            <Button variant="primary" fullWidth loading={busy} onClick={() => void saveTargets()}>
              Continue
            </Button>
          </StepCard>
        ) : null}

        {step === 'sources' ? (
          <StepCard
            title="Load job sources"
            description="JobOS reads public job boards directly from employers. The starter registry contains boards verified to be live."
          >
            {registryResult ? (
              <Callout tone="success" title={`${registryResult.added} companies added`}>
                You can add, edit, or disable any of them on the Companies screen at any time.
              </Callout>
            ) : (
              <Callout tone="info">
                These are Ashby, Lever, Greenhouse, and Recruitee boards — all public, all free. Add
                your own targets later by pasting a careers URL.
              </Callout>
            )}

            <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
              {registryResult ? (
                <Button variant="primary" onClick={() => setStep('scan')}>
                  Continue
                </Button>
              ) : (
                <>
                  <Button variant="primary" loading={busy} onClick={() => void loadRegistry()}>
                    Load starter registry
                  </Button>
                  <Button variant="ghost" onClick={() => setStep('scan')}>
                    Skip
                  </Button>
                </>
              )}
            </div>
          </StepCard>
        ) : null}

        {step === 'scan' ? (
          <StepCard
            title="Run your first scan"
            description="JobOS will fetch every enabled board, deduplicate the results, and score each posting against your profile."
          >
            {scanSummary ? (
              <Callout tone="success" title="Scan complete">
                Fetched {scanSummary.fetched} postings and stored {scanSummary.added} new jobs
                {scanSummary.failed > 0
                  ? `. ${scanSummary.failed} source(s) failed — see Diagnostics.`
                  : '.'}
              </Callout>
            ) : busy ? (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-3)',
                  padding: 'var(--space-5) 0',
                }}
              >
                <Spinner size={16} />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                  Scanning job boards — this takes a minute or two the first time.
                </span>
              </div>
            ) : (
              <Callout tone="info">
                A first scan across the starter registry typically discovers several thousand
                postings.
              </Callout>
            )}

            <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
              {scanSummary ? (
                <Button variant="primary" fullWidth onClick={() => void finish()}>
                  Open JobOS
                </Button>
              ) : (
                <>
                  <Button variant="primary" loading={busy} onClick={() => void runFirstScan()}>
                    Scan now
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => void finish()}>
                    Skip and open JobOS
                  </Button>
                </>
              )}
            </div>
          </StepCard>
        ) : null}
      </div>
    </div>
  );
}

function StepCard({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card padding="var(--space-6)">
      <h2
        style={{
          fontSize: 'var(--text-xl)',
          fontWeight: 620,
          letterSpacing: -0.3,
          marginBottom: 'var(--space-2)',
        }}
      >
        {title}
      </h2>
      <p
        style={{
          fontSize: 'var(--text-sm)',
          color: 'var(--text-secondary)',
          lineHeight: 1.65,
          marginBottom: 'var(--space-5)',
        }}
      >
        {description}
      </p>
      {children}
    </Card>
  );
}
