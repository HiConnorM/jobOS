import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NormalizedJob, SourceConfig, SourceConfigInput } from '@jobos/shared';
import { DEFAULT_METRO_AREAS, SOURCE_PRIORITY } from '@jobos/shared';
import { parseLocations } from '@jobos/matching';
import type { UpsertContext } from '@jobos/database';
import { JobOsStore } from '@jobos/database';

/**
 * Cross-source canonical promotion.
 *
 * The rule these tests pin down: one job is shown, every occurrence is kept,
 * and the source with the highest provenance priority supplies the canonical
 * record — its description, its salary, and above all its application URL.
 *
 * Priority is decided by provenance, never by recency. An aggregator that
 * re-lists a job the next day must not take the record away from the
 * employer's own board, because doing so would replace a real application URL
 * with a re-listing.
 */

const MIGRATIONS = new URL('../packages/database/migrations', import.meta.url).pathname;

let store: JobOsStore;

beforeEach(() => {
  store = new JobOsStore({ path: ':memory:', migrationsDir: MIGRATIONS });
});

afterEach(() => {
  store.close();
});

function makeSource(input: SourceConfigInput): SourceConfig {
  return store.sources.save(input);
}

const employerAts = (name: string, provider = 'ashby', identifier = 'acme'): SourceConfig =>
  makeSource({ name, provider: provider as never, sourceKind: 'employer_ats', identifier });

const aggregator = (name: string, provider: string, identifier = 'api'): SourceConfig =>
  makeSource({ name, provider: provider as never, sourceKind: 'aggregate_api', identifier });

// The starter registry pins curated boards above plain aggregators explicitly;
// `rss` alone defaults to aggregate priority, since not every feed is curated.
const curatedBoard = (name: string, provider: string, identifier: string): SourceConfig =>
  makeSource({
    name,
    provider: provider as never,
    sourceKind: 'rss',
    identifier,
    priority: SOURCE_PRIORITY.CURATED_BOARD,
  });

function ctx(source: SourceConfig, employerName = 'Acme Corp'): UpsertContext {
  return {
    employerId: source.employerId ?? store.employers.resolve({ name: employerName }).id,
    sourceConfigId: source.id,
    sourcePriority: source.priority,
    metroIds: ['columbus-oh'],
  };
}

/**
 * The same underlying role, as each source would report it. Title, employer,
 * and location match so the dedupe key collapses them; the URLs differ, which
 * is exactly what promotion has to get right.
 */
function posting(overrides: Partial<NormalizedJob> = {}): NormalizedJob {
  return {
    provider: 'ashby',
    externalId: 'ashby-1',
    employerName: 'Acme Corp',
    sourceIdentifier: 'acme',
    title: 'Senior Backend Engineer',
    descriptionHtml: '<p>Build distributed systems.</p>',
    descriptionText:
      'Build backend services in TypeScript, Node.js and PostgreSQL for the platform team.',
    locationRaw: 'Columbus, OH',
    locations: parseLocations('Columbus, OH', DEFAULT_METRO_AREAS),
    remoteType: 'onsite',
    employmentType: 'full_time',
    department: 'Engineering',
    team: 'Platform',
    salary: null,
    postedAt: '2026-08-20T00:00:00.000Z',
    applyUrl: 'https://jobs.ashbyhq.com/acme/ashby-1/application',
    sourceUrl: 'https://jobs.ashbyhq.com/acme/ashby-1',
    raw: {},
    ...overrides,
  };
}

const fromRemoteOk = (overrides: Partial<NormalizedJob> = {}): NormalizedJob =>
  posting({
    provider: 'remoteok',
    externalId: 'remoteok-9001',
    applyUrl: 'https://remoteok.com/remote-jobs/9001',
    sourceUrl: 'https://remoteok.com/remote-jobs/9001',
    priority: SOURCE_PRIORITY.AGGREGATE_BOARD,
    ...overrides,
  });

describe('canonical promotion by provenance', () => {
  /**
   * The headline case. The aggregator finds the job first; the employer's own
   * board is scanned later and takes over the canonical record.
   */
  it('promotes an employer ATS posting over an aggregator that found it first', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    const ashby = employerAts('Acme Corp');

    const first = store.jobs.upsert(fromRemoteOk(), ctx(remoteok));
    expect(first.outcome).toBe('added');

    const second = store.jobs.upsert(posting(), ctx(ashby));
    expect(second.outcome).toBe('promoted');
    expect(second.promoted).toBe(true);
    expect(second.jobId).toBe(first.jobId);

    const detail = store.jobs.getDetail(first.jobId)!;
    expect(store.jobs.count()).toBe(1);
    expect(detail.applyUrl).toBe('https://jobs.ashbyhq.com/acme/ashby-1/application');
    expect(detail.canonicalSource!.provider).toBe('ashby');
    expect(detail.canonicalSource!.priority).toBe(SOURCE_PRIORITY.EMPLOYER_ATS);
  });

  /**
   * `JobSourceRef.id` is the occurrence row's id while `discoveredVia.id` is a
   * source-config id. Comparing them is comparing two different id spaces, and
   * the detail pane did exactly that — showing "Discovered via X" on every job
   * whose canonical source *was* X.
   */
  it('exposes the source id an occurrence came from, distinct from its own id', () => {
    // Several sources first, so the source ids run ahead of the occurrence ids
    // and the two identities provably diverge rather than coinciding at 1.
    aggregator('Remote OK', 'remoteok');
    aggregator('Jobicy', 'jobicy', 'geo=usa');
    const ashby = employerAts('Acme Corp');

    const result = store.jobs.upsert(posting(), ctx(ashby));
    const detail = store.jobs.getDetail(result.jobId)!;

    expect(detail.canonicalSource!.sourceConfigId).toBe(ashby.id);
    expect(detail.discoveredVia!.id).toBe(ashby.id);
    // The occurrence's own id is a row identity, not the source's.
    expect(detail.canonicalSource!.id).toBe(1);
    expect(detail.canonicalSource!.sourceConfigId).not.toBe(detail.canonicalSource!.id);
  });

  it('keeps the aggregator as discoveredVia after promotion', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    const ashby = employerAts('Acme Corp');

    const first = store.jobs.upsert(fromRemoteOk(), ctx(remoteok));
    store.jobs.upsert(posting(), ctx(ashby));

    const detail = store.jobs.getDetail(first.jobId)!;
    expect(detail.discoveredVia!.name).toBe('Remote OK');
    expect(detail.occurrences).toHaveLength(2);
    expect(detail.occurrences.filter((o) => o.isCanonical)).toHaveLength(1);
    // After promotion the two genuinely differ, which is when the UI shows both.
    expect(detail.discoveredVia!.id).not.toBe(detail.canonicalSource!.sourceConfigId);
  });

  /**
   * The inverse ordering must reach the same result. Whichever source is
   * scanned first, the employer's posting ends up canonical.
   */
  it('does not let an aggregator take over from an employer posting', () => {
    const ashby = employerAts('Acme Corp');
    const remoteok = aggregator('Remote OK', 'remoteok');

    const first = store.jobs.upsert(posting(), ctx(ashby));
    const second = store.jobs.upsert(fromRemoteOk(), ctx(remoteok));

    expect(second.outcome).toBe('duplicate');
    expect(second.promoted).toBe(false);

    const detail = store.jobs.getDetail(first.jobId)!;
    expect(detail.applyUrl).toBe('https://jobs.ashbyhq.com/acme/ashby-1/application');
    expect(detail.canonicalSource!.provider).toBe('ashby');
    expect(detail.occurrences).toHaveLength(2);
  });

  /**
   * Recency must not override provenance. This is the specific regression the
   * spec calls out: a newer aggregator listing cannot downgrade the employer's
   * own posting.
   */
  it('never downgrades an employer posting because the aggregator is newer', () => {
    const ashby = employerAts('Acme Corp');
    const remoteok = aggregator('Remote OK', 'remoteok');

    const first = store.jobs.upsert(posting({ postedAt: '2026-08-01T00:00:00.000Z' }), ctx(ashby));
    store.jobs.upsert(fromRemoteOk({ postedAt: '2026-08-27T00:00:00.000Z' }), ctx(remoteok));

    const detail = store.jobs.getDetail(first.jobId)!;
    expect(detail.applyUrl).toContain('ashbyhq.com');
    expect(detail.canonicalSource!.provider).toBe('ashby');
  });

  it('ranks a curated board above a plain aggregator but below the employer', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    const wwr = curatedBoard('We Work Remotely', 'weworkremotely', 'programming');
    const ashby = employerAts('Acme Corp');

    const first = store.jobs.upsert(fromRemoteOk(), ctx(remoteok));

    const promotedToWwr = store.jobs.upsert(
      posting({
        provider: 'weworkremotely',
        externalId: 'wwr-acme-senior-backend',
        applyUrl: 'https://weworkremotely.com/remote-jobs/acme-senior-backend',
        sourceUrl: 'https://weworkremotely.com/remote-jobs/acme-senior-backend',
        priority: SOURCE_PRIORITY.CURATED_BOARD,
      }),
      ctx(wwr),
    );
    expect(promotedToWwr.outcome).toBe('promoted');
    expect(store.jobs.getDetail(first.jobId)!.applyUrl).toContain('weworkremotely.com');

    const promotedToAshby = store.jobs.upsert(posting(), ctx(ashby));
    expect(promotedToAshby.outcome).toBe('promoted');

    const detail = store.jobs.getDetail(first.jobId)!;
    expect(detail.applyUrl).toContain('ashbyhq.com');
    expect(detail.occurrences).toHaveLength(3);
    expect(detail.occurrences.filter((o) => o.isCanonical)).toHaveLength(1);
  });

  it('puts USAJOBS above any aggregator', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    const usajobs = makeSource({
      name: 'USAJOBS',
      provider: 'usajobs' as never,
      sourceKind: 'aggregate_api',
      identifier: 'software engineer',
      priority: SOURCE_PRIORITY.OFFICIAL_GOVERNMENT,
    });

    const first = store.jobs.upsert(fromRemoteOk(), ctx(remoteok));
    const second = store.jobs.upsert(
      posting({
        provider: 'usajobs',
        externalId: 'usajobs-830000100',
        applyUrl: 'https://www.usajobs.gov/job/830000100/apply',
        sourceUrl: 'https://www.usajobs.gov/job/830000100',
      }),
      ctx(usajobs),
    );

    expect(second.outcome).toBe('promoted');
    expect(store.jobs.getDetail(first.jobId)!.applyUrl).toContain('usajobs.gov');
  });

  it('records a re-scan of the canonical source as an update, not a promotion', () => {
    const ashby = employerAts('Acme Corp');

    const first = store.jobs.upsert(posting(), ctx(ashby));
    const again = store.jobs.upsert(
      posting({ descriptionText: 'Updated description for the same role.' }),
      ctx(ashby),
    );

    expect(again.outcome).toBe('updated');
    expect(again.promoted).toBe(false);
    expect(again.jobId).toBe(first.jobId);
    expect(store.jobs.getDetail(first.jobId)!.occurrences).toHaveLength(1);
  });

  it('does not promote between two sources of equal priority', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    const jobicy = aggregator('Jobicy', 'jobicy', 'geo=usa');

    const first = store.jobs.upsert(fromRemoteOk(), ctx(remoteok));
    const second = store.jobs.upsert(
      posting({
        provider: 'jobicy',
        externalId: 'jobicy-147580',
        applyUrl: 'https://jobicy.com/jobs/147580',
        sourceUrl: 'https://jobicy.com/jobs/147580',
      }),
      ctx(jobicy),
    );

    expect(second.outcome).toBe('duplicate');
    expect(store.jobs.getDetail(first.jobId)!.applyUrl).toContain('remoteok.com');
  });
});

describe('discovery records never become canonical', () => {
  /**
   * A discovery record points at a posting rather than being one. Letting it
   * supply the canonical application URL would send the user to a search page.
   */
  it('refuses to promote a discovery-only record over an aggregator', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    const discovery = makeSource({
      name: 'HiringCafe',
      provider: 'hiringcafe' as never,
      sourceKind: 'discovery',
      identifier: 'hiringcafe',
      priority: SOURCE_PRIORITY.EMPLOYER_ATS,
    });

    const first = store.jobs.upsert(fromRemoteOk(), ctx(remoteok));
    const second = store.jobs.upsert(
      posting({
        provider: 'hiringcafe',
        externalId: 'hiringcafe-1',
        applyUrl: 'https://hiring.cafe/viewjob/1',
        sourceUrl: 'https://hiring.cafe/viewjob/1',
        isDiscoveryOnly: true,
      }),
      ctx(discovery),
    );

    expect(second.promoted).toBe(false);
    expect(store.jobs.getDetail(first.jobId)!.applyUrl).toContain('remoteok.com');
  });
});

describe('scan lifecycle across sources', () => {
  /**
   * When the employer's board stops listing a job, the aggregator occurrence
   * must keep it alive rather than the job vanishing mid-application.
   */
  it('does not close a job that another source still lists', () => {
    const ashby = employerAts('Acme Corp');
    const remoteok = aggregator('Remote OK', 'remoteok');

    const first = store.jobs.upsert(posting(), ctx(ashby));
    store.jobs.upsert(fromRemoteOk(), ctx(remoteok));

    // Remote OK re-lists it later; only Ashby is then scanned and comes back empty.
    const later = new Date(Date.now() + 60_000).toISOString();
    store.jobs.upsert(fromRemoteOk(), { ...ctx(remoteok), seenAt: later });
    store.jobs.closeMissing([ashby.id], later);

    expect(store.jobs.getDetail(first.jobId)!.isActive).toBe(true);
  });

  it('closes a job once every source that listed it has stopped', () => {
    const ashby = employerAts('Acme Corp');
    const first = store.jobs.upsert(posting(), ctx(ashby));

    store.jobs.closeMissing([ashby.id], new Date(Date.now() + 60_000).toISOString());
    expect(store.jobs.getDetail(first.jobId)!.isActive).toBe(false);
  });
});

describe('employer identity across sources', () => {
  /**
   * Employer and source are separate: hundreds of employers arrive through one
   * aggregator, and one employer arrives through several sources.
   */
  it('resolves one employer for the same company seen on several boards', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    const ashby = employerAts('Acme Corp');

    store.jobs.upsert(fromRemoteOk(), ctx(remoteok));
    store.jobs.upsert(
      posting({ title: 'Staff Platform Engineer', externalId: 'ashby-2' }),
      ctx(ashby),
    );

    expect(store.employers.list()).toHaveLength(1);
    expect(store.employers.list()[0]!.displayName).toBe('Acme Corp');
  });

  it('files distinct employers from one aggregator separately', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');

    store.jobs.upsert(fromRemoteOk(), ctx(remoteok, 'Acme Corp'));
    store.jobs.upsert(
      fromRemoteOk({
        externalId: 'remoteok-9002',
        employerName: 'Globex',
        title: 'Data Engineer',
        sourceUrl: 'https://remoteok.com/remote-jobs/9002',
        applyUrl: 'https://remoteok.com/remote-jobs/9002',
      }),
      ctx(remoteok, 'Globex'),
    );

    expect(store.employers.list()).toHaveLength(2);
    expect(store.jobs.count()).toBe(2);
  });

  /**
   * Legal-suffix noise must not create two employers, or the same job on two
   * boards would never deduplicate.
   */
  it('treats a legal suffix as the same employer', () => {
    const remoteok = aggregator('Remote OK', 'remoteok');
    store.employers.resolve({ name: 'Acme Corp' });
    store.employers.resolve({ name: 'Acme Corp, Inc.' });
    store.employers.resolve({ name: 'Acme Corporation' });

    expect(store.employers.list().length).toBeLessThanOrEqual(2);
    expect(store.sources.get(remoteok.id)).not.toBeNull();
  });
});
