import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ApplicationStatus,
  JobFilter,
  JobListItem,
  JobSortKey,
  MatchTier,
  RoleFamily,
} from '@jobos/shared';
import { MATCH_TIER_LABELS, ROLE_FAMILY_LABELS, formatRelativeDate } from '@jobos/shared';
import { Badge, Button, ChipGroup, EmptyState, ScoreBadge, Select, TextInput } from '@jobos/ui';
import { invoke } from '../ipc.js';
import { useApp } from '../context.js';
import { useDebounced, useQuery } from '../hooks/useIpc.js';
import { ErrorBlock, LoadingBlock, ScreenLayout } from '../components/Layout.js';
import { JobDetailPane } from '../components/JobDetailPane.js';

const PAGE_SIZE = 60;

const SORT_OPTIONS: { value: JobSortKey; label: string }[] = [
  { value: 'fit', label: 'Highest fit' },
  { value: 'newest', label: 'Newest' },
  { value: 'salary', label: 'Highest salary' },
  { value: 'lowest_risk', label: 'Lowest risk' },
  { value: 'company', label: 'Company' },
];

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: 'open', label: 'Not actioned' },
  { value: 'saved', label: 'Saved' },
  { value: 'apply', label: 'To apply' },
  { value: 'applied', label: 'Applied' },
  { value: 'all', label: 'All statuses' },
];

export function DiscoverScreen() {
  const { toast, refreshData, dataVersion, focusedJobId, clearFocusedJob, scanProgress } = useApp();

  const [tiers, setTiers] = useState<MatchTier[]>([]);
  const [remoteTypes, setRemoteTypes] = useState<('remote' | 'hybrid' | 'onsite' | 'unknown')[]>(
    [],
  );
  const [metroIds, setMetroIds] = useState<string[]>([]);
  const [roleFamilies, setRoleFamilies] = useState<string[]>([]);
  const [statusMode, setStatusMode] = useState('open');
  const [minScore, setMinScore] = useState<number | null>(null);
  const [freshness, setFreshness] = useState<number | null>(null);
  const [excludeDegree, setExcludeDegree] = useState(false);
  const [excludeClearance, setExcludeClearance] = useState(false);
  const [minSalary, setMinSalary] = useState('');
  const [sort, setSort] = useState<JobSortKey>('fit');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showFilters, setShowFilters] = useState(false);

  const debouncedSearch = useDebounced(search);
  const listRef = useRef<HTMLDivElement>(null);

  // A job opened from another screen selects itself and clears the handoff.
  useEffect(() => {
    if (focusedJobId !== null) {
      setSelectedId(focusedJobId);
      clearFocusedJob();
    }
  }, [focusedJobId, clearFocusedJob]);

  const filter = useMemo<JobFilter>(() => {
    const base: JobFilter = {};
    if (tiers.length) base.tiers = tiers;
    if (remoteTypes.length) base.remoteTypes = remoteTypes;
    if (metroIds.length) base.metroIds = metroIds;
    // Facet values come straight from job_matches.primary_role_family, so they
    // are already RoleFamily keys rather than arbitrary strings.
    if (roleFamilies.length) base.roleFamilies = roleFamilies as RoleFamily[];
    if (minScore !== null) base.minScore = minScore;
    if (freshness !== null) base.discoveredWithinDays = freshness;
    if (excludeDegree) base.excludeDegreeRequired = true;
    if (excludeClearance) base.excludeClearanceRequired = true;
    const salary = Number.parseInt(minSalary, 10);
    if (Number.isFinite(salary) && salary > 0) base.minSalary = salary;
    if (debouncedSearch.trim()) base.search = debouncedSearch.trim();

    // "Not actioned" is the working queue: everything not yet dealt with.
    if (statusMode === 'open') base.statuses = ['discovered'];
    else if (statusMode !== 'all') base.statuses = [statusMode];

    return base;
  }, [
    tiers,
    remoteTypes,
    metroIds,
    roleFamilies,
    minScore,
    freshness,
    excludeDegree,
    excludeClearance,
    minSalary,
    debouncedSearch,
    statusMode,
  ]);

  const serializedFilter = JSON.stringify(filter);
  useEffect(() => setPage(0), [serializedFilter, sort]);

  const jobs = useQuery(
    'jobs:query',
    { filter, sort, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
    { deps: [dataVersion] },
  );
  const facets = useQuery('jobs:facets', { filter: {} }, { deps: [dataVersion] });

  // Memoised because the keyboard-navigation effect depends on this array.
  const items = useMemo(() => jobs.data?.items ?? [], [jobs.data]);
  const counts = jobs.data?.counts;
  const total = jobs.data?.total ?? 0;

  const selectedIndex = items.findIndex((j) => j.id === selectedId);

  const setStatus = useCallback(
    async (jobId: number, status: ApplicationStatus, message: string) => {
      try {
        await invoke('applications:setStatus', { jobId, status });
        toast(message, 'success');
        refreshData();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not update the job', 'danger');
      }
    },
    [toast, refreshData],
  );

  const openExternal = useCallback(
    async (job: JobListItem) => {
      try {
        await invoke('jobs:openExternal', { url: job.applyUrl });
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not open the posting', 'danger');
      }
    },
    [toast],
  );

  // J/K/A/S/X/Enter, suppressed while typing so the search box stays usable.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (items.length === 0) return;

      const key = e.key.toLowerCase();
      const current = items.findIndex((j) => j.id === selectedId);

      if (key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = items[Math.min(current + 1, items.length - 1)] ?? items[0];
        if (next) setSelectedId(next.id);
      } else if (key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = items[Math.max(current - 1, 0)] ?? items[0];
        if (next) setSelectedId(next.id);
      } else if (selectedId !== null) {
        if (key === 'a') {
          e.preventDefault();
          void setStatus(selectedId, 'apply', 'Marked to apply');
        } else if (key === 's') {
          e.preventDefault();
          void setStatus(selectedId, 'saved', 'Saved');
        } else if (key === 'x') {
          e.preventDefault();
          void setStatus(selectedId, 'skipped', 'Skipped');
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const job = items.find((j) => j.id === selectedId);
          if (job) void openExternal(job);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items, selectedId, setStatus, openExternal]);

  // Keep the selected row in view when moving by keyboard.
  useEffect(() => {
    if (selectedIndex < 0) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-row-index="${selectedIndex}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const activeFilterCount =
    tiers.length +
    remoteTypes.length +
    metroIds.length +
    roleFamilies.length +
    (minScore !== null ? 1 : 0) +
    (freshness !== null ? 1 : 0) +
    (excludeDegree ? 1 : 0) +
    (excludeClearance ? 1 : 0) +
    (minSalary ? 1 : 0);

  return (
    <ScreenLayout
      title="Discover"
      subtitle={
        jobs.loading
          ? 'Loading…'
          : `${total.toLocaleString()} job${total === 1 ? '' : 's'}${activeFilterCount > 0 ? ' matching filters' : ''}`
      }
      scroll={false}
      actions={
        <>
          <Button
            size="sm"
            variant={showFilters ? 'primary' : 'secondary'}
            onClick={() => setShowFilters((v) => !v)}
          >
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={Boolean(scanProgress)}
            onClick={async () => {
              try {
                toast('Scan started');
                await invoke('scan:run', {});
              } catch (err) {
                toast(err instanceof Error ? err.message : 'Scan failed', 'danger');
              }
            }}
          >
            Scan now
          </Button>
        </>
      }
      toolbar={
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            <div style={{ flex: 1, maxWidth: 340 }}>
              <TextInput
                value={search}
                onChange={setSearch}
                placeholder="Search title, company, description…"
                ariaLabel="Search jobs"
              />
            </div>
            <TierChips
              counts={counts}
              selected={tiers}
              onToggle={(tier) =>
                setTiers((c) => (c.includes(tier) ? c.filter((t) => t !== tier) : [...c, tier]))
              }
            />
            <div
              style={{
                marginLeft: 'auto',
                display: 'flex',
                gap: 'var(--space-2)',
                alignItems: 'center',
              }}
            >
              <div style={{ width: 150 }}>
                <Select
                  value={statusMode}
                  onChange={setStatusMode}
                  options={STATUS_OPTIONS}
                  ariaLabel="Status filter"
                />
              </div>
              <div style={{ width: 140 }}>
                <Select
                  value={sort}
                  onChange={setSort}
                  options={SORT_OPTIONS}
                  ariaLabel="Sort order"
                />
              </div>
            </div>
          </div>

          {showFilters ? (
            <FilterPanel
              facets={facets.data}
              remoteTypes={remoteTypes}
              setRemoteTypes={setRemoteTypes}
              metroIds={metroIds}
              setMetroIds={setMetroIds}
              roleFamilies={roleFamilies}
              setRoleFamilies={setRoleFamilies}
              minScore={minScore}
              setMinScore={setMinScore}
              freshness={freshness}
              setFreshness={setFreshness}
              excludeDegree={excludeDegree}
              setExcludeDegree={setExcludeDegree}
              excludeClearance={excludeClearance}
              setExcludeClearance={setExcludeClearance}
              minSalary={minSalary}
              setMinSalary={setMinSalary}
              onClear={() => {
                setTiers([]);
                setRemoteTypes([]);
                setMetroIds([]);
                setRoleFamilies([]);
                setMinScore(null);
                setFreshness(null);
                setExcludeDegree(false);
                setExcludeClearance(false);
                setMinSalary('');
              }}
            />
          ) : null}
        </div>
      }
    >
      <div style={{ display: 'flex', flex: 1, minHeight: 0, width: '100%' }}>
        <div
          ref={listRef}
          style={{ flex: selectedId === null ? 1 : '0 0 54%', minWidth: 0, overflowY: 'auto' }}
        >
          {jobs.loading && items.length === 0 ? (
            <LoadingBlock label="Loading jobs…" />
          ) : jobs.error ? (
            <ErrorBlock message={jobs.error} onRetry={jobs.refetch} />
          ) : items.length === 0 ? (
            <EmptyState
              title={
                activeFilterCount > 0 || search ? 'No jobs match these filters' : 'No jobs yet'
              }
              description={
                activeFilterCount > 0 || search
                  ? 'Try widening the filters, or clear them to see the full queue.'
                  : 'Run a scan to fetch postings from your enabled company sources.'
              }
              action={
                activeFilterCount > 0 || search ? (
                  <Button
                    onClick={() => {
                      setTiers([]);
                      setRemoteTypes([]);
                      setMetroIds([]);
                      setRoleFamilies([]);
                      setMinScore(null);
                      setFreshness(null);
                      setExcludeDegree(false);
                      setExcludeClearance(false);
                      setMinSalary('');
                      setSearch('');
                    }}
                  >
                    Clear filters
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => void invoke('scan:run', {})}>
                    Scan now
                  </Button>
                )
              }
            />
          ) : (
            <>
              <JobTable
                items={items}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onOpen={(job) => void openExternal(job)}
              />
              {total > PAGE_SIZE ? (
                <Pagination
                  page={page}
                  pageSize={PAGE_SIZE}
                  total={total}
                  onChange={(next) => {
                    setPage(next);
                    listRef.current?.scrollTo({ top: 0 });
                  }}
                />
              ) : null}
            </>
          )}
        </div>

        {selectedId !== null ? (
          <div
            style={{
              flex: '1 1 46%',
              minWidth: 380,
              borderLeft: '1px solid var(--border-subtle)',
              overflowY: 'auto',
              background: 'var(--bg-surface)',
            }}
          >
            <JobDetailPane jobId={selectedId} onClose={() => setSelectedId(null)} />
          </div>
        ) : null}
      </div>
    </ScreenLayout>
  );
}

// ---------------------------------------------------------------------------

function TierChips({
  counts,
  selected,
  onToggle,
}: {
  counts:
    { excellent: number; strong: number; possible: number; deprioritized: number } | undefined;
  selected: MatchTier[];
  onToggle: (tier: MatchTier) => void;
}) {
  const tiers: MatchTier[] = ['excellent', 'strong', 'possible', 'deprioritized'];
  return (
    <ChipGroup
      options={tiers.map((tier) => ({
        value: tier,
        label: MATCH_TIER_LABELS[tier].replace(' Match', ''),
        count: counts?.[tier],
      }))}
      selected={selected}
      onToggle={onToggle}
    />
  );
}

function JobTable({
  items,
  selectedId,
  onSelect,
  onOpen,
}: {
  items: JobListItem[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  onOpen: (job: JobListItem) => void;
}) {
  return (
    <div role="table" aria-label="Jobs">
      <div
        role="row"
        style={{
          display: 'grid',
          gridTemplateColumns: '46px minmax(0, 2.2fr) minmax(0, 1fr) minmax(0, 0.9fr) 132px 72px',
          gap: 'var(--space-3)',
          padding: '6px var(--space-6)',
          position: 'sticky',
          top: 0,
          zIndex: 2,
          background: 'var(--bg-base)',
          borderBottom: '1px solid var(--border-subtle)',
          fontSize: 'var(--text-2xs)',
          fontWeight: 600,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          color: 'var(--text-tertiary)',
        }}
      >
        <span>Fit</span>
        <span>Title</span>
        <span>Company</span>
        <span>Location</span>
        <span>Salary</span>
        <span>Found</span>
      </div>

      {items.map((job, index) => {
        const isSelected = job.id === selectedId;
        return (
          <div
            key={job.id}
            role="row"
            tabIndex={0}
            data-row-index={index}
            aria-selected={isSelected}
            onClick={() => onSelect(job.id)}
            onDoubleClick={() => onOpen(job)}
            onKeyDown={(e) => {
              if (e.key === ' ') {
                e.preventDefault();
                onSelect(job.id);
              }
            }}
            style={{
              display: 'grid',
              gridTemplateColumns:
                '46px minmax(0, 2.2fr) minmax(0, 1fr) minmax(0, 0.9fr) 132px 72px',
              gap: 'var(--space-3)',
              alignItems: 'center',
              padding: '7px var(--space-6)',
              borderBottom: '1px solid var(--border-subtle)',
              background: isSelected ? 'var(--bg-selected)' : 'transparent',
              borderLeft: `2px solid ${isSelected ? 'var(--accent)' : 'transparent'}`,
              cursor: 'pointer',
              fontSize: 'var(--text-sm)',
            }}
            onMouseEnter={(e) => {
              if (!isSelected) e.currentTarget.style.background = 'var(--bg-hover)';
            }}
            onMouseLeave={(e) => {
              if (!isSelected) e.currentTarget.style.background = 'transparent';
            }}
          >
            <ScoreBadge score={job.score} tier={job.tier} size="sm" />

            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontWeight: 500,
                  color: 'var(--text-primary)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={job.title}
              >
                {job.title}
              </div>
              <div
                style={{
                  display: 'flex',
                  gap: 4,
                  marginTop: 2,
                  alignItems: 'center',
                  flexWrap: 'wrap',
                }}
              >
                {job.primaryRoleFamily ? (
                  <Badge tone="neutral">{ROLE_FAMILY_LABELS[job.primaryRoleFamily]}</Badge>
                ) : null}
                {job.status !== 'discovered' ? (
                  <Badge tone="accent">{job.status.replace(/_/g, ' ')}</Badge>
                ) : null}
                {job.clearanceRequired ? (
                  <Badge tone="danger" title="Clearance required">
                    clearance
                  </Badge>
                ) : null}
                {job.degreeRequired ? (
                  <Badge tone="warning" title="Degree required">
                    degree
                  </Badge>
                ) : null}
              </div>
            </div>

            <div
              style={{
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
              title={job.employerName}
            >
              {job.employerName}
            </div>

            <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 5 }}>
              <RemoteDot type={job.remoteType} />
              <span
                style={{
                  color: 'var(--text-secondary)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  fontSize: 'var(--text-xs)',
                }}
                title={job.locationLabel}
              >
                {job.locationLabel}
              </span>
            </div>

            <div
              title={job.salaryLabel ?? undefined}
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 'var(--text-xs)',
                color: job.salaryLabel ? 'var(--text-secondary)' : 'var(--text-disabled)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                minWidth: 0,
              }}
            >
              {job.salaryLabel ?? '—'}
            </div>

            <div
              style={{
                fontSize: 'var(--text-xs)',
                color: 'var(--text-tertiary)',
                whiteSpace: 'nowrap',
              }}
            >
              {formatRelativeDate(job.firstSeenAt)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function RemoteDot({ type }: { type: JobListItem['remoteType'] }) {
  const config = {
    remote: { color: 'var(--tier-excellent)', label: 'Remote' },
    hybrid: { color: 'var(--tier-possible)', label: 'Hybrid' },
    onsite: { color: 'var(--text-tertiary)', label: 'Onsite' },
    unknown: { color: 'var(--border-strong)', label: 'Unspecified' },
  }[type];

  return (
    <span
      title={config.label}
      aria-label={config.label}
      style={{ width: 6, height: 6, borderRadius: '50%', background: config.color, flexShrink: 0 }}
    />
  );
}

function Pagination({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
}) {
  const pages = Math.ceil(total / pageSize);
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 'var(--space-3)',
        padding: 'var(--space-4)',
        fontSize: 'var(--text-sm)',
        color: 'var(--text-tertiary)',
      }}
    >
      <Button size="sm" disabled={page === 0} onClick={() => onChange(page - 1)}>
        Previous
      </Button>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}>
        {page + 1} / {pages}
      </span>
      <Button size="sm" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>
        Next
      </Button>
    </div>
  );
}

function FilterPanel(props: {
  facets: {
    metros: { value: string; label: string; count: number }[];
    roleFamilies: { value: string; label: string; count: number }[];
  } | null;
  remoteTypes: ('remote' | 'hybrid' | 'onsite' | 'unknown')[];
  setRemoteTypes: (v: ('remote' | 'hybrid' | 'onsite' | 'unknown')[]) => void;
  metroIds: string[];
  setMetroIds: (v: string[]) => void;
  roleFamilies: string[];
  setRoleFamilies: (v: string[]) => void;
  minScore: number | null;
  setMinScore: (v: number | null) => void;
  freshness: number | null;
  setFreshness: (v: number | null) => void;
  excludeDegree: boolean;
  setExcludeDegree: (v: boolean) => void;
  excludeClearance: boolean;
  setExcludeClearance: (v: boolean) => void;
  minSalary: string;
  setMinSalary: (v: string) => void;
  onClear: () => void;
}) {
  const toggle = <T,>(list: T[], value: T, set: (v: T[]) => void): void => {
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  };

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
        gap: 'var(--space-4)',
        padding: 'var(--space-4)',
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 'var(--radius-lg)',
      }}
    >
      <FilterGroup label="Work arrangement">
        <ChipGroup
          options={[
            { value: 'remote' as const, label: 'Remote' },
            { value: 'hybrid' as const, label: 'Hybrid' },
            { value: 'onsite' as const, label: 'Onsite' },
            { value: 'unknown' as const, label: 'Unspecified' },
          ]}
          selected={props.remoteTypes}
          onToggle={(v) => toggle(props.remoteTypes, v, props.setRemoteTypes)}
        />
      </FilterGroup>

      <FilterGroup label="Minimum fit">
        <ChipGroup
          options={[
            { value: '90', label: '90%+' },
            { value: '80', label: '80%+' },
            { value: '70', label: '70%+' },
          ]}
          selected={props.minScore === null ? [] : [String(props.minScore)]}
          onToggle={(v) => props.setMinScore(props.minScore === Number(v) ? null : Number(v))}
        />
      </FilterGroup>

      <FilterGroup label="Discovered">
        <ChipGroup
          options={[
            { value: '1', label: 'Today' },
            { value: '7', label: 'This week' },
            { value: '30', label: 'This month' },
          ]}
          selected={props.freshness === null ? [] : [String(props.freshness)]}
          onToggle={(v) => props.setFreshness(props.freshness === Number(v) ? null : Number(v))}
        />
      </FilterGroup>

      <FilterGroup label="Requirements">
        <ChipGroup
          options={[
            { value: 'degree', label: 'No degree required' },
            { value: 'clearance', label: 'No clearance' },
          ]}
          selected={[
            ...(props.excludeDegree ? ['degree'] : []),
            ...(props.excludeClearance ? ['clearance'] : []),
          ]}
          onToggle={(v) => {
            if (v === 'degree') props.setExcludeDegree(!props.excludeDegree);
            else props.setExcludeClearance(!props.excludeClearance);
          }}
        />
      </FilterGroup>

      <FilterGroup label="Minimum salary">
        <TextInput
          value={props.minSalary}
          onChange={props.setMinSalary}
          type="number"
          placeholder="e.g. 120000"
          ariaLabel="Minimum salary"
        />
      </FilterGroup>

      {props.facets && props.facets.metros.length > 0 ? (
        <FilterGroup label="Metro">
          <ChipGroup
            options={props.facets.metros
              .slice(0, 14)
              .map((m) => ({ value: m.value, label: m.label, count: m.count }))}
            selected={props.metroIds}
            onToggle={(v) => toggle(props.metroIds, v, props.setMetroIds)}
          />
        </FilterGroup>
      ) : null}

      {props.facets && props.facets.roleFamilies.length > 0 ? (
        <FilterGroup label="Role family">
          <ChipGroup
            options={props.facets.roleFamilies
              .slice(0, 14)
              .map((r) => ({ value: r.value, label: r.label, count: r.count }))}
            selected={props.roleFamilies}
            onToggle={(v) => toggle(props.roleFamilies, v, props.setRoleFamilies)}
          />
        </FilterGroup>
      ) : null}

      <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
        <Button size="sm" variant="ghost" onClick={props.onClear}>
          Clear all filters
        </Button>
      </div>
    </div>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      <div
        style={{
          fontSize: 'var(--text-2xs)',
          fontWeight: 600,
          letterSpacing: 0.5,
          textTransform: 'uppercase',
          color: 'var(--text-tertiary)',
        }}
      >
        {label}
      </div>
      {children}
    </div>
  );
}
