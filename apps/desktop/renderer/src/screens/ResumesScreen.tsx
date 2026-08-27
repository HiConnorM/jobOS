import { useState } from 'react';
import type { CandidateSkill, ResumeVariant, SkillConfidence } from '@jobos/shared';
import { RESUME_VARIANTS, RESUME_VARIANT_LABELS } from '@jobos/shared';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  EmptyState,
  Field,
  Modal,
  SectionTitle,
  Select,
  TextInput,
} from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

const CONFIDENCE_LABELS: Record<SkillConfidence, string> = {
  demonstrated: 'Demonstrated',
  familiar: 'Familiar',
  exposure: 'Exposure only',
};

const CONFIDENCE_TONE: Record<SkillConfidence, 'success' | 'accent' | 'neutral'> = {
  demonstrated: 'success',
  familiar: 'accent',
  exposure: 'neutral',
};

/**
 * Resumes and the candidate profile.
 *
 * The profile section is deliberately editable and blunt about what JobOS
 * believes: the degree and clearance flags are shown as explicit checkboxes,
 * because those two facts drive real penalties and the app must never quietly
 * assert either one.
 */
export function ResumesScreen() {
  const { toast, refreshData, dataVersion } = useApp();
  const resumes = useQuery('resume:list', undefined, { deps: [dataVersion] });
  const candidate = useQuery('candidate:get', undefined, { deps: [dataVersion] });

  const [importing, setImporting] = useState(false);
  const [variantPicker, setVariantPicker] = useState<{ path: string; filename: string } | null>(
    null,
  );
  const [chosenVariant, setChosenVariant] = useState<ResumeVariant>('software_engineering');
  const [skillEditorOpen, setSkillEditorOpen] = useState(false);

  const dossier = candidate.data;
  const list = resumes.data ?? [];

  const pickAndImport = async (): Promise<void> => {
    try {
      const picked = await invoke('resume:pickFile');
      if (!picked) return;
      setVariantPicker(picked);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open the file picker', 'danger');
    }
  };

  const runImport = async (): Promise<void> => {
    if (!variantPicker) return;
    setImporting(true);
    try {
      const result = await invoke('resume:import', {
        path: variantPicker.path,
        variant: chosenVariant,
      });
      toast(`Imported ${result.resume.filename}`, 'success');
      setVariantPicker(null);
      refreshData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not import that resume', 'danger');
    } finally {
      setImporting(false);
    }
  };

  return (
    <ScreenLayout
      title="Resumes & profile"
      subtitle={
        dossier
          ? `${dossier.skills.length} skills · ${dossier.experiences.length} roles`
          : 'No profile yet'
      }
      actions={
        <Button variant="primary" size="sm" onClick={() => void pickAndImport()}>
          Import resume
        </Button>
      }
    >
      <Page width={980}>
        {resumes.loading && candidate.loading ? (
          <LoadingBlock />
        ) : resumes.error ? (
          <ErrorBlock message={resumes.error} onRetry={resumes.refetch} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
            <section>
              <SectionTitle>Resume variants</SectionTitle>
              {list.length === 0 ? (
                <EmptyState
                  title="No resumes imported"
                  description="Import a PDF, TXT, or Markdown resume. JobOS parses it locally to build your profile — the file never leaves this machine."
                  action={
                    <Button variant="primary" onClick={() => void pickAndImport()}>
                      Import resume
                    </Button>
                  }
                />
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                    gap: 'var(--space-3)',
                  }}
                >
                  {RESUME_VARIANTS.map((variant) => {
                    const forVariant = list.filter((r) => r.variant === variant);
                    return (
                      <Card key={variant}>
                        <div
                          style={{
                            fontSize: 'var(--text-sm)',
                            fontWeight: 600,
                            marginBottom: 'var(--space-2)',
                          }}
                        >
                          {RESUME_VARIANT_LABELS[variant]}
                        </div>
                        {forVariant.length === 0 ? (
                          <div
                            style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}
                          >
                            No resume for this variant yet.
                          </div>
                        ) : (
                          forVariant.map((resume) => (
                            <div
                              key={resume.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 'var(--space-2)',
                                padding: '4px 0',
                                fontSize: 'var(--text-xs)',
                              }}
                            >
                              <span
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  color: 'var(--text-secondary)',
                                }}
                                title={resume.path}
                              >
                                {resume.filename}
                              </span>
                              {resume.isActive ? (
                                <Badge tone="success">active</Badge>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={async () => {
                                    await invoke('resume:setActive', { id: resume.id });
                                    resumes.refetch();
                                  }}
                                >
                                  Use
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Show in Finder"
                                onClick={() => void invoke('resume:reveal', { id: resume.id })}
                              >
                                ↗
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Remove from JobOS (the file itself is not deleted)"
                                onClick={async () => {
                                  await invoke('resume:delete', { id: resume.id });
                                  toast('Resume removed from JobOS', 'success');
                                  resumes.refetch();
                                }}
                              >
                                ✕
                              </Button>
                            </div>
                          ))
                        )}
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>

            {dossier ? (
              <>
                <section>
                  <SectionTitle>Verified facts</SectionTitle>
                  <Card>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                        gap: 'var(--space-4)',
                      }}
                    >
                      <ProfileField
                        label="Name"
                        value={dossier.profile.fullName}
                        onSave={(fullName) => invoke('candidate:updateProfile', { fullName })}
                      />
                      <ProfileField
                        label="Email"
                        value={dossier.profile.email ?? ''}
                        onSave={(email) => invoke('candidate:updateProfile', { email })}
                      />
                      <ProfileField
                        label="Location"
                        value={dossier.profile.location ?? ''}
                        onSave={(location) => invoke('candidate:updateProfile', { location })}
                      />
                      <ProfileField
                        label="Years of experience"
                        value={
                          dossier.profile.yearsExperience === null
                            ? ''
                            : String(dossier.profile.yearsExperience)
                        }
                        hint="Used directly in scoring. Leave blank if unsure."
                        onSave={(raw) => {
                          const parsed = Number.parseFloat(raw);
                          return invoke('candidate:updateProfile', {
                            yearsExperience: Number.isFinite(parsed) ? parsed : null,
                          });
                        }}
                      />
                      <ProfileField
                        label="GitHub"
                        value={dossier.profile.githubUrl ?? ''}
                        onSave={(githubUrl) =>
                          invoke('candidate:updateProfile', { githubUrl: githubUrl || null })
                        }
                      />
                      <ProfileField
                        label="LinkedIn"
                        value={dossier.profile.linkedinUrl ?? ''}
                        onSave={(linkedinUrl) =>
                          invoke('candidate:updateProfile', { linkedinUrl: linkedinUrl || null })
                        }
                      />
                    </div>

                    <div
                      style={{
                        marginTop: 'var(--space-5)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--space-2)',
                      }}
                    >
                      <Callout tone="info">
                        These flags are asserted to employers through scoring and saved answers.
                        JobOS leaves them off unless your resume proved them.
                      </Callout>
                      <Checkbox
                        checked={dossier.profile.hasCompletedBachelors}
                        onChange={async (hasCompletedBachelors) => {
                          await invoke('candidate:updateProfile', { hasCompletedBachelors });
                          refreshData();
                        }}
                        label="I have completed a bachelor's degree"
                      />
                      <Checkbox
                        checked={dossier.profile.hasCompletedMasters}
                        onChange={async (hasCompletedMasters) => {
                          await invoke('candidate:updateProfile', { hasCompletedMasters });
                          refreshData();
                        }}
                        label="I have completed a master's degree or higher"
                      />
                      <Checkbox
                        checked={dossier.profile.hasSecurityClearance}
                        onChange={async (hasSecurityClearance) => {
                          await invoke('candidate:updateProfile', { hasSecurityClearance });
                          refreshData();
                        }}
                        label="I hold an active security clearance"
                      />
                      <Checkbox
                        checked={dossier.profile.openToRelocation}
                        onChange={async (openToRelocation) => {
                          await invoke('candidate:updateProfile', { openToRelocation });
                          refreshData();
                        }}
                        label="I am open to relocation"
                      />
                    </div>
                  </Card>
                </section>

                <section>
                  <SectionTitle
                    action={
                      <Button size="sm" variant="ghost" onClick={() => setSkillEditorOpen(true)}>
                        Edit skills
                      </Button>
                    }
                  >
                    Skills ({dossier.skills.length})
                  </SectionTitle>
                  <Card>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {dossier.skills.map((skill) => (
                        <Badge
                          key={skill.name}
                          tone={CONFIDENCE_TONE[skill.confidence]}
                          title={CONFIDENCE_LABELS[skill.confidence]}
                        >
                          {skill.name}
                          {skill.confidence !== 'demonstrated' ? ` · ${skill.confidence}` : ''}
                        </Badge>
                      ))}
                    </div>
                  </Card>
                </section>

                <section>
                  <SectionTitle>Experience</SectionTitle>
                  <Card>
                    {dossier.experiences.length === 0 ? (
                      <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-tertiary)' }}>
                        No roles were parsed from your resume.
                      </div>
                    ) : (
                      dossier.experiences.map((experience, index) => (
                        <div
                          key={`${experience.employer}-${index}`}
                          style={{
                            paddingBottom: 'var(--space-3)',
                            marginBottom: 'var(--space-3)',
                            borderBottom:
                              index === dossier.experiences.length - 1
                                ? 'none'
                                : '1px solid var(--border-subtle)',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'baseline',
                              gap: 'var(--space-2)',
                            }}
                          >
                            <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                              {experience.title}
                            </span>
                            <span
                              style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}
                            >
                              {experience.employer}
                            </span>
                            <span
                              style={{
                                marginLeft: 'auto',
                                fontSize: 'var(--text-xs)',
                                color: 'var(--text-tertiary)',
                              }}
                            >
                              {experience.startDate ?? '?'} –{' '}
                              {experience.isCurrent ? 'Present' : (experience.endDate ?? '?')}
                            </span>
                          </div>
                          {experience.highlights.length > 0 ? (
                            <ul
                              style={{
                                margin: '6px 0 0',
                                paddingLeft: 16,
                                fontSize: 'var(--text-xs)',
                                color: 'var(--text-tertiary)',
                                lineHeight: 1.7,
                              }}
                            >
                              {experience.highlights.slice(0, 4).map((highlight, i) => (
                                <li key={i}>{highlight}</li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ))
                    )}
                  </Card>
                </section>

                <section>
                  <SectionTitle>Education</SectionTitle>
                  <Card>
                    {dossier.education.length === 0 ? (
                      <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-tertiary)' }}>
                        No education was parsed from your resume.
                      </div>
                    ) : (
                      dossier.education.map((entry, index) => (
                        <div
                          key={`${entry.institution}-${index}`}
                          style={{ marginBottom: 'var(--space-3)' }}
                        >
                          <div
                            style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
                          >
                            <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                              {entry.institution}
                            </span>
                            <Badge tone={entry.completed ? 'success' : 'warning'}>
                              {entry.completed ? 'completed' : 'not completed'}
                            </Badge>
                          </div>
                          <div
                            style={{
                              fontSize: 'var(--text-xs)',
                              color: 'var(--text-tertiary)',
                              marginTop: 2,
                            }}
                          >
                            {entry.credential}
                            {entry.startDate
                              ? ` · ${entry.startDate} – ${entry.endDate ?? 'present'}`
                              : ''}
                          </div>
                          {entry.notes ? (
                            <div
                              style={{
                                fontSize: 'var(--text-xs)',
                                color: 'var(--text-tertiary)',
                                marginTop: 3,
                                fontStyle: 'italic',
                              }}
                            >
                              {entry.notes}
                            </div>
                          ) : null}
                        </div>
                      ))
                    )}
                  </Card>
                </section>
              </>
            ) : (
              <Callout tone="info" title="No candidate profile yet">
                Import a resume to build your profile. Until then, jobs are discovered and stored
                but not scored.
              </Callout>
            )}
          </div>
        )}
      </Page>

      <Modal
        open={variantPicker !== null}
        onClose={() => setVariantPicker(null)}
        title="Import resume"
        footer={
          <>
            <Button variant="ghost" onClick={() => setVariantPicker(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={importing} onClick={() => void runImport()}>
              Import
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
            <code style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}>
              {variantPicker?.filename}
            </code>
          </div>
          <Field
            label="Which variant is this?"
            hint="JobOS recommends the best-fitting variant per job."
          >
            <Select
              value={chosenVariant}
              onChange={setChosenVariant}
              options={RESUME_VARIANTS.map((v) => ({ value: v, label: RESUME_VARIANT_LABELS[v] }))}
              ariaLabel="Resume variant"
            />
          </Field>
          <Callout tone="info">
            JobOS reads the file in place and stores only its path and a content hash. Your resume
            is never copied or uploaded anywhere.
          </Callout>
        </div>
      </Modal>

      <SkillEditor
        open={skillEditorOpen}
        skills={dossier?.skills ?? []}
        onClose={() => setSkillEditorOpen(false)}
        onSave={async (skills) => {
          await invoke('candidate:saveSkills', { skills });
          toast('Skills updated', 'success');
          setSkillEditorOpen(false);
          refreshData();
        }}
      />
    </ScreenLayout>
  );
}

function ProfileField({
  label,
  value,
  hint,
  onSave,
}: {
  label: string;
  value: string;
  hint?: string;
  onSave: (value: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(value);
  const [dirty, setDirty] = useState(false);

  return (
    <Field label={label} hint={hint}>
      <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
        <TextInput
          value={dirty ? draft : value}
          onChange={(next) => {
            setDraft(next);
            setDirty(true);
          }}
          ariaLabel={label}
        />
        {dirty ? (
          <Button
            size="sm"
            onClick={async () => {
              await onSave(draft);
              setDirty(false);
            }}
          >
            Save
          </Button>
        ) : null}
      </div>
    </Field>
  );
}

function SkillEditor({
  open,
  skills,
  onClose,
  onSave,
}: {
  open: boolean;
  skills: CandidateSkill[];
  onClose: () => void;
  onSave: (skills: CandidateSkill[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState<CandidateSkill[]>(skills);
  const [saving, setSaving] = useState(false);

  // Reset the draft whenever the modal opens with a new skill set.
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setDraft(skills);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit skills"
      width={620}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await onSave(draft);
              } finally {
                setSaving(false);
              }
            }}
          >
            Save skills
          </Button>
        </>
      }
    >
      <Callout tone="info">
        Confidence matters: <strong>demonstrated</strong> scores in full, <strong>familiar</strong>{' '}
        at 85%, and <strong>exposure only</strong> at 40%. Setting these honestly keeps your fit
        scores meaningful.
      </Callout>

      <div
        style={{
          marginTop: 'var(--space-4)',
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          maxHeight: 380,
          overflowY: 'auto',
        }}
      >
        {draft.map((skill, index) => (
          <div
            key={skill.name}
            style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
          >
            <span style={{ flex: 1, fontSize: 'var(--text-sm)' }}>{skill.name}</span>
            <div style={{ width: 165 }}>
              <Select
                value={skill.confidence}
                ariaLabel={`Confidence for ${skill.name}`}
                onChange={(confidence) => {
                  const next = [...draft];
                  next[index] = { ...skill, confidence };
                  setDraft(next);
                }}
                options={[
                  { value: 'demonstrated' as const, label: 'Demonstrated' },
                  { value: 'familiar' as const, label: 'Familiar' },
                  { value: 'exposure' as const, label: 'Exposure only' },
                ]}
              />
            </div>
            <Button
              size="sm"
              variant="ghost"
              title="Remove skill"
              onClick={() => setDraft(draft.filter((_, i) => i !== index))}
            >
              ✕
            </Button>
          </div>
        ))}
      </div>
    </Modal>
  );
}
