import { useState } from 'react';
import type { TailoredResume } from '@jobos/shared';
import { RESUME_VARIANT_LABELS } from '@jobos/shared';
import { Badge, Button, Callout, Card } from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { ErrorBlock, LoadingBlock } from './Layout.js';

/**
 * The tailored resume for one job.
 *
 * Presented as a review surface rather than a finished artefact, because the
 * user is the one signing their name to it. Every choice is shown alongside
 * what it was based on: which bullets lead and why, what was set aside, and —
 * most importantly — what the posting asked for that this resume genuinely
 * cannot evidence.
 *
 * That last part is deliberately not hidden behind a disclosure. A tool that
 * quietly omits the gaps trains you to trust a document you have not checked.
 */
export function TailorPanel({ jobId }: { jobId: number }) {
  const { toast } = useApp();
  const [resume, setResume] = useState<TailoredResume | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [showOmitted, setShowOmitted] = useState(false);

  const build = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      setResume(await invoke('tailor:preview', { jobId }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build a tailored resume');
    } finally {
      setLoading(false);
    }
  };

  const exportPdf = async (): Promise<void> => {
    setExporting(true);
    try {
      const result = await invoke('tailor:export', { jobId });
      if (result) toast(`Saved ${result.filename}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'danger');
    } finally {
      setExporting(false);
    }
  };

  if (!resume && !loading && !error) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', lineHeight: 1.6 }}>
          Builds a resume for this posting from your existing one — choosing which of your real
          bullets lead, which projects earn the space, and which skills to list first. It never
          writes new claims, and it tells you what it could not evidence.
        </div>
        <div>
          <Button size="sm" onClick={() => void build()}>
            Tailor my resume for this job
          </Button>
        </div>
      </div>
    );
  }

  if (loading) return <LoadingBlock label="Selecting your strongest evidence…" />;
  if (error) return <ErrorBlock message={error} onRetry={() => void build()} />;
  if (!resume) return null;

  const keptCount = resume.experiences.reduce((n, e) => n + e.bullets.length, 0);
  const omittedCount = resume.experiences.reduce((n, e) => n + e.omitted.length, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      <div
        style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}
      >
        <Badge tone="accent">{RESUME_VARIANT_LABELS[resume.variant]}</Badge>
        <Badge tone="neutral">{keptCount} bullets kept</Badge>
        {omittedCount > 0 ? <Badge tone="neutral">{omittedCount} set aside</Badge> : null}
        <div style={{ flex: 1 }} />
        <Button size="sm" variant="primary" loading={exporting} onClick={() => void exportPdf()}>
          Export PDF
        </Button>
      </div>

      {/*
        The gaps come first. Burying them under the flattering parts is how a
        review surface stops being one.
      */}
      {resume.gaps.length > 0 ? (
        <Callout tone="warning" title="This posting asks for things your resume does not show">
          <div style={{ fontSize: 'var(--text-xs)', lineHeight: 1.6 }}>
            {resume.gaps.join(', ')}.
            <div style={{ marginTop: 4, color: 'var(--text-tertiary)' }}>
              Left out rather than implied. If you do have this experience and it is missing from
              your resume, add it on the Resumes screen — JobOS will not claim it for you.
            </div>
          </div>
        </Callout>
      ) : (
        <Callout tone="success">Your resume evidences everything this posting asked for.</Callout>
      )}

      {resume.evidence.length > 0 ? (
        <Section title="What backs up each requirement">
          {resume.evidence.map((item) => (
            <div key={item.requirement} style={{ marginBottom: 'var(--space-2)' }}>
              <Badge tone="success">{item.requirement}</Badge>
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--text-secondary)',
                  marginTop: 3,
                  lineHeight: 1.55,
                }}
              >
                {item.bulletText}
              </div>
            </div>
          ))}
        </Section>
      ) : null}

      <Section title="Experience, reordered for this posting">
        {resume.experiences
          .filter((experience) => experience.bullets.length > 0)
          .map((experience) => (
            <div
              key={`${experience.employer}-${experience.title}`}
              style={{ marginBottom: 'var(--space-3)' }}
            >
              <div style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>
                {experience.employer} · {experience.title}
              </div>
              {experience.bullets.map((bullet) => (
                <div
                  key={bullet.id}
                  style={{
                    display: 'flex',
                    gap: 6,
                    fontSize: 'var(--text-xs)',
                    color: 'var(--text-secondary)',
                    marginTop: 4,
                    lineHeight: 1.55,
                  }}
                >
                  <span style={{ color: 'var(--text-tertiary)' }}>–</span>
                  <span>
                    {bullet.text}
                    {bullet.matched.length > 0 ? (
                      <span style={{ marginLeft: 6 }}>
                        {bullet.matched.map((skill) => (
                          <Badge key={skill} tone="success">
                            {skill}
                          </Badge>
                        ))}
                      </span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          ))}
      </Section>

      {omittedCount > 0 ? (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setShowOmitted(!showOmitted)}>
            {showOmitted ? 'Hide' : 'Show'} the {omittedCount} bullets set aside
          </Button>
          {showOmitted ? (
            <Card>
              <div
                style={{
                  fontSize: 'var(--text-2xs)',
                  color: 'var(--text-tertiary)',
                  marginBottom: 6,
                }}
              >
                Still true, just less relevant to this posting. Nothing is deleted from your resume.
              </div>
              {resume.experiences.flatMap((experience) =>
                experience.omitted.map((bullet) => (
                  <div
                    key={bullet.id}
                    style={{
                      fontSize: 'var(--text-xs)',
                      color: 'var(--text-tertiary)',
                      marginTop: 4,
                      lineHeight: 1.55,
                    }}
                  >
                    – {bullet.text}
                  </div>
                )),
              )}
            </Card>
          ) : null}
        </div>
      ) : null}

      {resume.rationale.length > 0 ? (
        <Section title="Why it looks like this">
          {resume.rationale.map((line) => (
            <div
              key={line}
              style={{
                fontSize: 'var(--text-2xs)',
                color: 'var(--text-tertiary)',
                lineHeight: 1.6,
                marginTop: 3,
              }}
            >
              {line}
            </div>
          ))}
        </Section>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div
        style={{
          fontSize: 'var(--text-2xs)',
          fontWeight: 600,
          letterSpacing: 0.6,
          textTransform: 'uppercase',
          color: 'var(--text-tertiary)',
          marginBottom: 'var(--space-2)',
        }}
      >
        {title}
      </div>
      {children}
    </div>
  );
}
