import { useState } from 'react';
import type {
  ApplicationStatus,
  DimensionScore,
  JobDetail,
  SourceAttribution,
} from '@jobos/shared';
import {
  APPLICATION_STATUS_LABELS,
  MATCH_TIER_LABELS,
  RESUME_VARIANT_LABELS,
  ROLE_FAMILY_LABELS,
  SCORE_DIMENSION_LABELS,
  SENIORITY_LABELS,
  SOURCE_KIND_LABELS,
  formatRelativeDate,
} from '@jobos/shared';
import {
  Badge,
  Button,
  Callout,
  ScoreBadge,
  ScoreBar,
  Select,
  TextArea,
  TIER_COLORS,
} from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock } from './Layout.js';
import { TailorPanel } from './TailorPanel.js';
import { FreshnessPanel } from './FreshnessPanel.js';

const STATUS_CHOICES: { value: ApplicationStatus; label: string }[] = (
  [
    'discovered',
    'saved',
    'apply',
    'applied',
    'recruiter_screen',
    'interview',
    'technical_interview',
    'final_interview',
    'offer',
    'rejected',
    'withdrawn',
    'skipped',
  ] as ApplicationStatus[]
).map((status) => ({ value: status, label: APPLICATION_STATUS_LABELS[status] }));

export function JobDetailPane({ jobId, onClose }: { jobId: number; onClose: () => void }) {
  const { toast, refreshData, dataVersion } = useApp();
  const job = useQuery('jobs:get', { id: jobId }, { deps: [dataVersion] });
  const [note, setNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  if (job.loading && !job.data) return <LoadingBlock label="Loading job…" />;
  if (job.error) return <ErrorBlock message={job.error} onRetry={job.refetch} />;
  if (!job.data) return <ErrorBlock message="That job no longer exists." />;

  const detail = job.data;

  // Each board's required credit is shown once, however many of its postings
  // contributed to this record.
  const attributions: SourceAttribution[] = detail
    ? [
        ...new Map(
          detail.occurrences
            .map((occurrence) => occurrence.attribution)
            .filter((a): a is SourceAttribution => a !== null)
            .map((a) => [a.text, a]),
        ).values(),
      ]
    : [];
  const match = detail.match;

  const setStatus = async (status: ApplicationStatus): Promise<void> => {
    try {
      await invoke('applications:setStatus', { jobId, status });
      toast(`Marked ${APPLICATION_STATUS_LABELS[status]}`, 'success');
      refreshData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update the job', 'danger');
    }
  };

  const openPosting = async (): Promise<void> => {
    try {
      await invoke('jobs:openExternal', { url: detail.applyUrl });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open the posting', 'danger');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 2,
          padding: 'var(--space-5) var(--space-5) var(--space-4)',
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-surface)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-3)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2
              style={{
                fontSize: 'var(--text-lg)',
                fontWeight: 600,
                lineHeight: 1.3,
                marginBottom: 3,
              }}
            >
              {detail.title}
            </h2>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
              {detail.employerName}
              {detail.companyIndustry ? ` · ${detail.companyIndustry}` : ''}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} title="Close">
            ✕
          </Button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 'var(--space-3)' }}>
          <Badge tone="neutral">{detail.locationLabel}</Badge>
          <Badge
            tone={
              detail.remoteType === 'remote'
                ? 'success'
                : detail.remoteType === 'hybrid'
                  ? 'warning'
                  : 'neutral'
            }
          >
            {detail.remoteType === 'unknown' ? 'arrangement unspecified' : detail.remoteType}
          </Badge>
          {detail.salaryLabel ? (
            <Badge tone="accent" mono>
              {detail.salaryLabel}
            </Badge>
          ) : null}
          {detail.postedAt ? (
            <Badge tone="neutral">posted {formatRelativeDate(detail.postedAt)}</Badge>
          ) : null}
          <Badge tone="neutral">{detail.provider}</Badge>
          {!detail.isActive ? <Badge tone="danger">no longer listed</Badge> : null}
        </div>

        <div
          style={{
            display: 'flex',
            gap: 'var(--space-2)',
            marginTop: 'var(--space-4)',
            flexWrap: 'wrap',
          }}
        >
          <Button variant="primary" size="sm" onClick={() => void openPosting()}>
            Open original posting
          </Button>
          <Button size="sm" onClick={() => void setStatus('apply')}>
            Apply
          </Button>
          <Button size="sm" onClick={() => void setStatus('saved')}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void setStatus('skipped')}>
            Skip
          </Button>
        </div>
      </div>

      <div
        style={{
          padding: 'var(--space-5)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-6)',
        }}
      >
        {match ? (
          <FitBreakdown match={match} />
        ) : (
          <Callout tone="warning" title="Not scored yet">
            Import a resume so JobOS can score this job against your profile.
          </Callout>
        )}

        {/* Status & notes */}
        <section>
          <SectionHeading>Application</SectionHeading>
          <div
            style={{
              display: 'flex',
              gap: 'var(--space-3)',
              alignItems: 'flex-end',
              marginBottom: 'var(--space-3)',
            }}
          >
            <div style={{ flex: 1, maxWidth: 220 }}>
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--text-secondary)',
                  marginBottom: 4,
                }}
              >
                Status
              </div>
              <Select
                value={detail.application?.status ?? 'discovered'}
                onChange={(status) => void setStatus(status)}
                options={STATUS_CHOICES}
                ariaLabel="Application status"
              />
            </div>
            {detail.application?.appliedAt ? (
              <div
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--text-tertiary)',
                  paddingBottom: 6,
                }}
              >
                Applied {formatRelativeDate(detail.application.appliedAt)}
              </div>
            ) : null}
          </div>

          {detail.application?.notes ? (
            <pre
              style={{
                fontSize: 'var(--text-xs)',
                color: 'var(--text-secondary)',
                background: 'var(--bg-sunken)',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                whiteSpace: 'pre-wrap',
                fontFamily: 'var(--font-sans)',
                margin: '0 0 var(--space-3)',
                lineHeight: 1.6,
              }}
            >
              {detail.application.notes}
            </pre>
          ) : null}

          <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-end' }}>
            <div style={{ flex: 1 }}>
              <TextArea value={note} onChange={setNote} placeholder="Add a note…" rows={2} />
            </div>
            <Button
              size="sm"
              loading={savingNote}
              disabled={note.trim().length === 0}
              onClick={async () => {
                setSavingNote(true);
                try {
                  await invoke('applications:addNote', { jobId, note: note.trim() });
                  setNote('');
                  refreshData();
                  toast('Note added', 'success');
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Could not add the note', 'danger');
                } finally {
                  setSavingNote(false);
                }
              }}
            >
              Add note
            </Button>
          </div>
        </section>

        {/* Requirements */}
        {match && match.analysis.hardRequirements.length > 0 ? (
          <section>
            <SectionHeading>Requirements detected</SectionHeading>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              {match.analysis.hardRequirements.map((requirement, index) => (
                <div
                  key={`${requirement.kind}-${index}`}
                  style={{
                    padding: 'var(--space-3)',
                    background: 'var(--bg-sunken)',
                    borderRadius: 'var(--radius-md)',
                    borderLeft: `2px solid ${
                      requirement.severity === 'blocking'
                        ? 'var(--danger)'
                        : requirement.severity === 'major'
                          ? 'var(--warning)'
                          : 'var(--border-strong)'
                    }`,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      gap: 'var(--space-2)',
                      alignItems: 'center',
                      marginBottom: 3,
                    }}
                  >
                    <span style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>
                      {requirement.label}
                    </span>
                    {requirement.isSoftened ? <Badge tone="success">softened</Badge> : null}
                  </div>
                  {requirement.evidence ? (
                    <div
                      style={{
                        fontSize: 'var(--text-xs)',
                        color: 'var(--text-tertiary)',
                        lineHeight: 1.6,
                        fontStyle: 'italic',
                      }}
                    >
                      “{requirement.evidence}”
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Freshness — how old this posting really is, versus what it claims. */}
        <section>
          <SectionHeading>How fresh this posting is</SectionHeading>
          <FreshnessPanel freshness={detail.freshness} />
        </section>

        {/* Provenance */}
        <section>
          <SectionHeading>Where this came from</SectionHeading>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            <ProvenanceRow label="Employer">
              <span>{detail.employerName}</span>
              {detail.employerDomain ? (
                <span style={{ color: 'var(--text-tertiary)' }}> · {detail.employerDomain}</span>
              ) : null}
              {detail.employerCareerUrl ? (
                <>
                  {' '}
                  <a
                    href={detail.employerCareerUrl}
                    onClick={(e) => {
                      e.preventDefault();
                      void invoke('jobs:openExternal', { url: detail.employerCareerUrl! });
                    }}
                    style={{ color: 'var(--accent)', textDecoration: 'none' }}
                  >
                    careers ↗
                  </a>
                </>
              ) : null}
            </ProvenanceRow>

            {detail.canonicalSource ? (
              <ProvenanceRow label="Canonical source">
                <span>{detail.canonicalSource.sourceName ?? detail.canonicalSource.provider}</span>
                <Badge tone="neutral">
                  {detail.canonicalSource.sourceKind
                    ? SOURCE_KIND_LABELS[detail.canonicalSource.sourceKind]
                    : detail.canonicalSource.provider}
                </Badge>
                <Badge
                  tone={detail.canonicalSource.priority >= 90 ? 'success' : 'neutral'}
                  mono
                  title="Provenance priority"
                >
                  P{detail.canonicalSource.priority}
                </Badge>
              </ProvenanceRow>
            ) : null}

            {/*
              Kept even after an employer posting takes over, so the board that
              surfaced the job still gets credit and the user can judge how the
              job reached them.
            */}
            {detail.discoveredVia &&
            detail.discoveredVia.id !== detail.canonicalSource?.sourceConfigId ? (
              <ProvenanceRow label="Discovered via">
                <span>{detail.discoveredVia.name}</span>
              </ProvenanceRow>
            ) : null}

            {detail.occurrences.length > 1 ? (
              <ProvenanceRow label="Also listed on">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {detail.occurrences
                    .filter((occurrence) => !occurrence.isCanonical)
                    .map((occurrence) => (
                      <a
                        key={`${occurrence.id}-${occurrence.sourceUrl}`}
                        href={occurrence.sourceUrl}
                        onClick={(e) => {
                          e.preventDefault();
                          void invoke('jobs:openExternal', { url: occurrence.sourceUrl });
                        }}
                        style={{ textDecoration: 'none' }}
                        title={`Seen ${formatRelativeDate(occurrence.lastSeenAt)}`}
                      >
                        <Badge tone="neutral">
                          {occurrence.sourceName ?? occurrence.provider} ↗
                        </Badge>
                      </a>
                    ))}
                </div>
              </ProvenanceRow>
            ) : null}

            <ProvenanceRow label="Original application">
              <a
                href={detail.applyUrl}
                onClick={(e) => {
                  e.preventDefault();
                  void invoke('jobs:openExternal', { url: detail.applyUrl });
                }}
                style={{
                  color: 'var(--accent)',
                  textDecoration: 'none',
                  wordBreak: 'break-all',
                  fontSize: 'var(--text-xs)',
                }}
              >
                {detail.applyUrl} ↗
              </a>
            </ProvenanceRow>
          </div>

          {/*
            Several boards make attribution a condition of using their feed, so
            it is rendered wherever their data is shown rather than buried in
            settings.
          */}
          {attributions.length > 0 ? (
            <div
              style={{
                marginTop: 'var(--space-3)',
                paddingTop: 'var(--space-2)',
                borderTop: '1px solid var(--border-subtle)',
                fontSize: 'var(--text-2xs)',
                color: 'var(--text-tertiary)',
                lineHeight: 1.6,
              }}
            >
              {attributions.map((attribution) => (
                <div key={attribution.text}>
                  {attribution.url ? (
                    <a
                      href={attribution.url}
                      onClick={(e) => {
                        e.preventDefault();
                        void invoke('jobs:openExternal', { url: attribution.url! });
                      }}
                      style={{ color: 'inherit' }}
                    >
                      {attribution.text}
                    </a>
                  ) : (
                    attribution.text
                  )}
                </div>
              ))}
            </div>
          ) : null}
        </section>

        {/* Tailored resume — only useful once the job has been scored. */}
        {detail.match ? (
          <section>
            <SectionHeading>Your resume for this job</SectionHeading>
            <TailorPanel jobId={detail.id} />
          </section>
        ) : null}

        {/* Description */}
        <section>
          <SectionHeading>Description</SectionHeading>
          <div
            style={{
              fontSize: 'var(--text-sm)',
              lineHeight: 1.7,
              color: 'var(--text-secondary)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            {/*
              Rendered as plain text, never as HTML. The description comes from a
              third-party job board, and injecting it into the DOM would be the
              one place remote content could reach the renderer.
            */}
            {detail.descriptionText || 'No description was published for this posting.'}
          </div>
        </section>
      </div>
    </div>
  );
}

type JobMatchDetail = NonNullable<JobDetail['match']>;

function FitBreakdown({ match }: { match: JobMatchDetail }) {
  const [expanded, setExpanded] = useState(false);
  const tierColor = TIER_COLORS[match.tier];

  return (
    <section>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-3)',
          marginBottom: 'var(--space-4)',
        }}
      >
        <ScoreBadge score={match.score} tier={match.tier} size="lg" />
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: tierColor.fg }}>
            {MATCH_TIER_LABELS[match.tier]}
          </div>
          <div style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)' }}>
            {ROLE_FAMILY_LABELS[match.analysis.primaryRoleFamily]} ·{' '}
            {SENIORITY_LABELS[match.analysis.seniority]} level
            {match.analysis.minYearsExperience !== null
              ? ` · ${match.analysis.minYearsExperience}+ yrs asked`
              : ''}
          </div>
        </div>
        <Badge tone="accent" title="Resume variant JobOS suggests leading with">
          {RESUME_VARIANT_LABELS[match.recommendedResumeVariant]}
        </Badge>
      </div>

      <div style={{ display: 'grid', gap: 'var(--space-4)', gridTemplateColumns: '1fr' }}>
        {match.explanation.strengths.length > 0 ? (
          <ExplanationList
            title="Strong matches"
            marker="+"
            color="var(--tier-excellent)"
            items={match.explanation.strengths}
          />
        ) : null}
        {match.explanation.partials.length > 0 ? (
          <ExplanationList
            title="Partial matches"
            marker="~"
            color="var(--tier-possible)"
            items={match.explanation.partials}
          />
        ) : null}
        {match.explanation.risks.length > 0 ? (
          <ExplanationList
            title="Risks"
            marker="−"
            color="var(--danger)"
            items={match.explanation.risks}
          />
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        style={{
          marginTop: 'var(--space-3)',
          padding: 0,
          background: 'none',
          border: 'none',
          color: 'var(--text-tertiary)',
          fontSize: 'var(--text-xs)',
          cursor: 'pointer',
        }}
      >
        {expanded ? '▾ Hide score breakdown' : '▸ Show score breakdown'}
      </button>

      {expanded ? (
        <div
          style={{ marginTop: 'var(--space-3)', display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          {match.dimensions.map((dimension: DimensionScore) => (
            <div
              key={dimension.dimension}
              style={{
                display: 'grid',
                gridTemplateColumns: '150px 1fr 54px',
                gap: 'var(--space-3)',
                alignItems: 'center',
              }}
            >
              <span
                style={{
                  fontSize: 'var(--text-xs)',
                  color: dimension.applicable ? 'var(--text-secondary)' : 'var(--text-disabled)',
                }}
                title={dimension.detail}
              >
                {SCORE_DIMENSION_LABELS[dimension.dimension]}
              </span>
              {dimension.applicable ? (
                <ScoreBar ratio={dimension.ratio} />
              ) : (
                <span
                  style={{
                    fontSize: 'var(--text-2xs)',
                    color: 'var(--text-disabled)',
                    fontStyle: 'italic',
                  }}
                >
                  not applicable to this posting
                </span>
              )}
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 'var(--text-2xs)',
                  color: 'var(--text-tertiary)',
                  textAlign: 'right',
                }}
              >
                {dimension.applicable ? `${dimension.points}/${dimension.weight}` : '—'}
              </span>
            </div>
          ))}

          {match.penalties.length > 0 ? (
            <div
              style={{
                marginTop: 'var(--space-2)',
                paddingTop: 'var(--space-2)',
                borderTop: '1px solid var(--border-subtle)',
              }}
            >
              {match.penalties.map((penalty) => (
                <div
                  key={penalty.code}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--danger)',
                    padding: '2px 0',
                  }}
                  title={penalty.evidence}
                >
                  <span>{penalty.label}</span>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>−{penalty.points}</span>
                </div>
              ))}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--text-tertiary)',
                  marginTop: 4,
                  paddingTop: 4,
                  borderTop: '1px solid var(--border-subtle)',
                }}
              >
                <span>Base {match.baseScore} after penalties</span>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{match.score}</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function ExplanationList({
  title,
  marker,
  color,
  items,
}: {
  title: string;
  marker: string;
  color: string;
  items: string[];
}) {
  return (
    <div>
      <div
        style={{
          fontSize: 'var(--text-2xs)',
          fontWeight: 600,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          color: 'var(--text-tertiary)',
          marginBottom: 5,
        }}
      >
        {title}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {items.map((item, index) => (
          <div
            key={`${item}-${index}`}
            style={{ display: 'flex', gap: 7, fontSize: 'var(--text-sm)', lineHeight: 1.55 }}
          >
            <span style={{ color, fontFamily: 'var(--font-mono)', flexShrink: 0, width: 8 }}>
              {marker}
            </span>
            <span style={{ color: 'var(--text-secondary)' }}>{item}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProvenanceRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'baseline' }}>
      <div
        style={{
          fontSize: 'var(--text-2xs)',
          color: 'var(--text-tertiary)',
          minWidth: 110,
          flexShrink: 0,
        }}
      >
        {label}
      </div>
      <div
        style={{
          fontSize: 'var(--text-sm)',
          display: 'flex',
          alignItems: 'center',
          gap: 5,
          flexWrap: 'wrap',
          minWidth: 0,
        }}
      >
        {children}
      </div>
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h3
      style={{
        fontSize: 'var(--text-2xs)',
        fontWeight: 600,
        letterSpacing: 0.6,
        textTransform: 'uppercase',
        color: 'var(--text-tertiary)',
        marginBottom: 'var(--space-3)',
      }}
    >
      {children}
    </h3>
  );
}
