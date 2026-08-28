import { SOURCE_KIND_LABELS, formatPercent } from '@jobos/shared';
import { Badge, Card, Callout, EmptyState, SectionTitle, Stat } from '@jobos/ui';
import { useApp } from '../context.js';
import { useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, Page, ScreenLayout } from '../components/Layout.js';

/**
 * Conversion analytics over the local application history.
 *
 * Every number here comes from what actually happened on this machine, so the
 * screen is honest about small samples: a 100% interview rate from one
 * application is noise, and the UI says so rather than presenting it as a
 * finding.
 */
export function AnalyticsScreen() {
  const { dataVersion } = useApp();
  const overview = useQuery('analytics:overview', undefined, { deps: [dataVersion] });
  const missingSkills = useQuery(
    'analytics:missingSkills',
    { minScore: 80, limit: 20 },
    { deps: [dataVersion] },
  );
  const metros = useQuery('analytics:metros', { minScore: 70 }, { deps: [dataVersion] });
  const sources = useQuery('analytics:sources', undefined, { deps: [dataVersion] });

  if (overview.loading && !overview.data) {
    return (
      <ScreenLayout title="Analytics">
        <LoadingBlock />
      </ScreenLayout>
    );
  }
  if (overview.error) {
    return (
      <ScreenLayout title="Analytics">
        <ErrorBlock message={overview.error} onRetry={overview.refetch} />
      </ScreenLayout>
    );
  }
  if (!overview.data) return null;

  const data = overview.data;
  const hasApplications = data.totalApplications > 0;

  return (
    <ScreenLayout
      title="Analytics"
      subtitle={`${data.totalApplications} applications · ${data.totalInterviews} reached an interview`}
    >
      <Page width={1080}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}>
          {!hasApplications ? (
            <Callout tone="info" title="No application history yet">
              Once you mark jobs as applied, this screen shows which role families, cities, salary
              bands, and resume variants actually convert into interviews.
            </Callout>
          ) : (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                  gap: 'var(--space-4)',
                }}
              >
                <Card>
                  <Stat label="Applications" value={data.totalApplications} />
                </Card>
                <Card>
                  <Stat label="Reached interview" value={data.totalInterviews} tone="accent" />
                </Card>
                <Card>
                  <Stat
                    label="Interview rate"
                    value={formatPercent(data.overallInterviewRate)}
                    tone={data.overallInterviewRate > 0.1 ? 'success' : undefined}
                  />
                </Card>
              </div>

              {data.totalApplications < 10 ? (
                <Callout tone="warning">
                  With {data.totalApplications} application{data.totalApplications === 1 ? '' : 's'}
                  , these rates are not yet meaningful. Treat them as a running tally rather than a
                  signal until you have a few dozen.
                </Callout>
              ) : null}

              {data.roleFamilies.length > 0 ? (
                <section>
                  <SectionTitle>Interview rate by role family</SectionTitle>
                  <Card padding="0">
                    <RateTable
                      rows={data.roleFamilies.map((row) => ({
                        label: row.label,
                        applications: row.applications,
                        interviews: row.interviews,
                        rate: row.interviewRate,
                        extra:
                          row.offers > 0
                            ? `${row.offers} offer${row.offers === 1 ? '' : 's'}`
                            : undefined,
                      }))}
                    />
                  </Card>
                </section>
              ) : null}

              {data.resumes.length > 0 ? (
                <section>
                  <SectionTitle>Resume performance</SectionTitle>
                  <Card padding="0">
                    <RateTable
                      rows={data.resumes.map((row) => ({
                        label: row.label,
                        applications: row.applications,
                        interviews: row.interviews,
                        rate: row.interviewRate,
                      }))}
                    />
                  </Card>
                </section>
              ) : null}

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                  gap: 'var(--space-4)',
                }}
              >
                {data.remoteVsOnsite.length > 0 ? (
                  <section>
                    <SectionTitle>Remote vs onsite</SectionTitle>
                    <Card padding="0">
                      <RateTable
                        rows={data.remoteVsOnsite.map((row) => ({
                          label: row.label,
                          applications: row.applications,
                          interviews: row.interviews,
                          rate: row.interviewRate,
                        }))}
                      />
                    </Card>
                  </section>
                ) : null}

                {data.salaryBands.length > 0 ? (
                  <section>
                    <SectionTitle>Salary bands</SectionTitle>
                    <Card padding="0">
                      <RateTable
                        rows={data.salaryBands.map((row) => ({
                          label: row.band,
                          applications: row.applications,
                          interviews: row.interviews,
                          rate: row.interviewRate,
                        }))}
                      />
                    </Card>
                  </section>
                ) : null}
              </div>

              <section>
                <SectionTitle>Pipeline</SectionTitle>
                <Card>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)' }}>
                    {data.funnel
                      .filter((stage) => stage.count > 0)
                      .map((stage) => (
                        <div
                          key={stage.status}
                          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                        >
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: 'var(--text-md)',
                              fontWeight: 600,
                              color: 'var(--text-primary)',
                            }}
                          >
                            {stage.count}
                          </span>
                          <span
                            style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}
                          >
                            {stage.label}
                          </span>
                        </div>
                      ))}
                  </div>
                </Card>
              </section>
            </>
          )}

          {/*
            Source performance answers the question the Sources screen cannot:
            not "did it fetch?" but "was it worth having?". A source with a high
            duplicate rate and no unique finds is one to turn off, and one whose
            jobs keep being promoted away is doing useful discovery even though
            it owns none of the final records.
          */}
          <section>
            <SectionTitle>Source performance</SectionTitle>
            {sources.loading && !sources.data ? (
              <LoadingBlock />
            ) : (sources.data ?? []).length === 0 ? (
              <Card>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-tertiary)' }}>
                  No sources have been scanned yet.
                </div>
              </Card>
            ) : (
              <Card padding="0">
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      'minmax(160px, 2fr) 64px repeat(5, minmax(58px, 1fr)) minmax(70px, 1fr)',
                    gap: 'var(--space-2)',
                    padding: 'var(--space-2) var(--space-4)',
                    borderBottom: '1px solid var(--border-subtle)',
                    fontSize: 'var(--text-2xs)',
                    textTransform: 'uppercase',
                    letterSpacing: 0.5,
                    color: 'var(--text-tertiary)',
                  }}
                >
                  <span>Source</span>
                  <span style={{ textAlign: 'right' }} title="Provenance priority">
                    Pri
                  </span>
                  <span style={{ textAlign: 'right' }} title="Postings reported">
                    Found
                  </span>
                  <span style={{ textAlign: 'right' }} title="Jobs no other source reported">
                    Unique
                  </span>
                  <span style={{ textAlign: 'right' }} title="Also reported elsewhere">
                    Dupes
                  </span>
                  <span
                    style={{ textAlign: 'right' }}
                    title="Jobs where this source supplies the record shown"
                  >
                    Canon
                  </span>
                  <span style={{ textAlign: 'right' }} title="Matches scoring 80 or above">
                    High fit
                  </span>
                  <span style={{ textAlign: 'right' }} title="Applications sent from this source">
                    Applied
                  </span>
                </div>

                {(sources.data ?? []).map((source, index) => (
                  <div
                    key={source.sourceId}
                    style={{
                      display: 'grid',
                      gridTemplateColumns:
                        'minmax(160px, 2fr) 64px repeat(5, minmax(58px, 1fr)) minmax(70px, 1fr)',
                      gap: 'var(--space-2)',
                      alignItems: 'center',
                      padding: 'var(--space-3) var(--space-4)',
                      borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)',
                      opacity: source.enabled ? 1 : 0.55,
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 500,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={source.name}
                      >
                        {source.name}
                      </div>
                      <div style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)' }}>
                        {SOURCE_KIND_LABELS[source.sourceKind]}
                        {source.promotedAway > 0 ? ` · ${source.promotedAway} promoted away` : ''}
                        {source.lastError ? ' · failing' : ''}
                      </div>
                    </div>

                    <div style={{ textAlign: 'right' }}>
                      <Badge tone={source.priority >= 90 ? 'success' : 'neutral'} mono>
                        {source.priority}
                      </Badge>
                    </div>

                    <Number value={source.fetched} />
                    <Number value={source.unique} emphasis={source.unique > 0} />
                    <Number
                      value={source.duplicates}
                      hint={source.fetched > 0 ? formatPercent(source.duplicateRate) : undefined}
                    />
                    <Number value={source.canonical} />
                    <Number value={source.highFit} emphasis={source.highFit > 0} />
                    <Number value={source.applications} />
                  </div>
                ))}
              </Card>
            )}
          </section>

          {/* Missing skills works from discovered jobs, so it is useful before
              any application has been sent. */}
          <section>
            <SectionTitle>Missing skills among 80%+ matches</SectionTitle>
            {missingSkills.loading ? (
              <LoadingBlock />
            ) : (missingSkills.data ?? []).length === 0 ? (
              <Card>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-tertiary)' }}>
                  No gaps found yet — scan and score some jobs first.
                </div>
              </Card>
            ) : (
              <Card padding="0">
                {(missingSkills.data ?? []).map((skill, index) => (
                  <div
                    key={skill.skill}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-3)',
                      padding: 'var(--space-3) var(--space-4)',
                      borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)',
                    }}
                  >
                    <span style={{ flex: 1, fontSize: 'var(--text-sm)', fontWeight: 500 }}>
                      {skill.skill}
                    </span>
                    <span
                      style={{
                        fontSize: 'var(--text-xs)',
                        color: 'var(--text-tertiary)',
                        minWidth: 130,
                      }}
                      title={skill.exampleTitles.join(' · ')}
                    >
                      {skill.exampleTitles[0] ?? ''}
                    </span>
                    <Badge tone="neutral" mono>
                      avg {skill.averageScore}
                    </Badge>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 'var(--text-sm)',
                        fontWeight: 600,
                        minWidth: 44,
                        textAlign: 'right',
                      }}
                    >
                      {skill.jobCount}
                    </span>
                  </div>
                ))}
              </Card>
            )}
          </section>

          <section>
            <SectionTitle>Metro opportunity</SectionTitle>
            {metros.loading ? (
              <LoadingBlock />
            ) : (metros.data ?? []).length === 0 ? (
              <Card>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-tertiary)' }}>
                  No metro-located matches yet. Most remote roles have no metro, so this fills in as
                  onsite and hybrid postings are discovered.
                </div>
              </Card>
            ) : (
              <Card padding="0">
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 2fr) 70px 70px 96px 84px 84px',
                    gap: 'var(--space-3)',
                    padding: '6px var(--space-4)',
                    borderBottom: '1px solid var(--border-subtle)',
                    fontSize: 'var(--text-2xs)',
                    fontWeight: 600,
                    letterSpacing: 0.5,
                    textTransform: 'uppercase',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  <span>Metro</span>
                  <span>Roles</span>
                  <span>Avg fit</span>
                  <span>Median pay</span>
                  <span>Degree</span>
                  <span>Clearance</span>
                </div>
                {(metros.data ?? []).map((metro) => (
                  <div
                    key={metro.metroId}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 2fr) 70px 70px 96px 84px 84px',
                      gap: 'var(--space-3)',
                      alignItems: 'center',
                      padding: 'var(--space-2) var(--space-4)',
                      borderBottom: '1px solid var(--border-subtle)',
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    <span style={{ fontWeight: 500 }}>{metro.metroName}</span>
                    <span style={{ fontFamily: 'var(--font-mono)' }}>{metro.matchingRoles}</span>
                    <span
                      style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}
                    >
                      {metro.averageScore}
                    </span>
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 'var(--text-xs)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {metro.medianSalary ? `$${Math.round(metro.medianSalary / 1000)}K` : '—'}
                    </span>
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
                      {formatPercent(metro.degreeRequiredPct, 0)}
                    </span>
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
                      {formatPercent(metro.clearanceRequiredPct, 0)}
                    </span>
                  </div>
                ))}
              </Card>
            )}
          </section>

          {data.topTechnologies.length > 0 ? (
            <section>
              <SectionTitle>Technologies in your best matches</SectionTitle>
              <Card>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {data.topTechnologies.map((tech) => (
                    <Badge key={tech.skill} tone="accent">
                      {tech.skill} · {tech.jobCount}
                    </Badge>
                  ))}
                </div>
              </Card>
            </section>
          ) : null}
        </div>
      </Page>
    </ScreenLayout>
  );
}

function RateTable({
  rows,
}: {
  rows: { label: string; applications: number; interviews: number; rate: number; extra?: string }[];
}) {
  if (rows.length === 0) {
    return <EmptyState title="No data yet" />;
  }

  return (
    <>
      {rows.map((row, index) => (
        <div
          key={row.label}
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) 60px 60px 70px',
            gap: 'var(--space-3)',
            alignItems: 'center',
            padding: 'var(--space-3) var(--space-4)',
            borderTop: index === 0 ? 'none' : '1px solid var(--border-subtle)',
            fontSize: 'var(--text-sm)',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontWeight: 500,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {row.label}
            </div>
            {row.extra ? (
              <div style={{ fontSize: 'var(--text-2xs)', color: 'var(--success)' }}>
                {row.extra}
              </div>
            ) : null}
          </div>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--text-xs)',
              color: 'var(--text-tertiary)',
            }}
          >
            {row.applications}
          </span>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--text-xs)',
              color: 'var(--text-secondary)',
            }}
          >
            {row.interviews}
          </span>
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--text-sm)',
              fontWeight: 600,
              textAlign: 'right',
              color:
                row.rate >= 0.15
                  ? 'var(--success)'
                  : row.rate >= 0.05
                    ? 'var(--text-primary)'
                    : 'var(--text-tertiary)',
            }}
          >
            {formatPercent(row.rate)}
          </span>
        </div>
      ))}
    </>
  );
}

/** One right-aligned figure in the source-performance table. */
function Number({
  value,
  emphasis = false,
  hint,
}: {
  value: number;
  emphasis?: boolean;
  hint?: string;
}) {
  return (
    <div style={{ textAlign: 'right', fontFamily: 'var(--font-mono)' }}>
      <span
        style={{
          fontWeight: emphasis ? 600 : 400,
          color: value === 0 ? 'var(--text-tertiary)' : 'var(--text-primary)',
        }}
      >
        {value}
      </span>
      {hint ? (
        <span style={{ fontSize: 'var(--text-2xs)', color: 'var(--text-tertiary)' }}> {hint}</span>
      ) : null}
    </div>
  );
}
