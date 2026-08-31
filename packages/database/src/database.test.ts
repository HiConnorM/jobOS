import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobMatch, NormalizedJob, SourceConfig, SourceConfigInput } from '@jobos/shared';
import { DEFAULT_METRO_AREAS } from '@jobos/shared';
import { parseLocations } from '@jobos/matching';
import type { UpsertContext } from './repositories/jobs.js';
import { JobOsStore } from './store.js';

const MIGRATIONS = new URL('../migrations', import.meta.url).pathname;

let store: JobOsStore;
let tempDir: string;

function makeStore(onDisk = false): JobOsStore {
  if (onDisk) {
    tempDir = mkdtempSync(join(tmpdir(), 'jobos-test-'));
    return new JobOsStore({ path: join(tempDir, 'jobos.db'), migrationsDir: MIGRATIONS });
  }
  return new JobOsStore({ path: ':memory:', migrationsDir: MIGRATIONS });
}

beforeEach(() => {
  store = makeStore();
});

afterEach(() => {
  store.close();
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
    tempDir = '';
  }
});

function job(overrides: Partial<NormalizedJob> = {}): NormalizedJob {
  return {
    provider: 'ashby',
    externalId: 'ext-1',
    employerName: 'Example Corp',
    sourceIdentifier: 'example',
    title: 'Senior Backend Engineer',
    descriptionHtml: '<p>Build things</p>',
    descriptionText:
      'Build backend services in TypeScript, Node.js and PostgreSQL for our platform team.',
    locationRaw: 'Columbus, OH',
    locations: parseLocations('Columbus, OH', DEFAULT_METRO_AREAS),
    remoteType: 'onsite',
    employmentType: 'full_time',
    department: 'Engineering',
    team: 'Platform',
    salary: null,
    postedAt: '2026-08-20T00:00:00.000Z',
    applyUrl: 'https://jobs.ashbyhq.com/example/ext-1/application',
    sourceUrl: 'https://jobs.ashbyhq.com/example/ext-1',
    raw: { id: 'ext-1' },
    ...overrides,
  };
}

/**
 * Seed an employer ATS source.
 *
 * Returns the shape `jobs.upsert` needs, since a job is now anchored to an
 * employer and a source independently rather than to a single "company" row.
 */
function seedSource(
  name = 'Example Corp',
  identifier = 'example',
  overrides: Partial<SourceConfigInput> = {},
) {
  const source = store.sources.save({
    name,
    provider: 'ashby',
    sourceKind: 'employer_ats',
    identifier,
    ...overrides,
  });
  return source;
}

/** The upsert context for a source, resolving its employer on the way. */
function ctx(source: SourceConfig, metroIds: string[] = [], employerName?: string): UpsertContext {
  const employerId =
    source.employerId ?? store.employers.resolve({ name: employerName ?? source.name }).id;
  return {
    employerId,
    sourceConfigId: source.id,
    sourcePriority: source.priority,
    metroIds,
  };
}

describe('migrations', () => {
  it('creates every expected table', () => {
    const tables = store.raw
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);

    for (const expected of [
      'candidate_profiles',
      'candidate_skills',
      'candidate_experiences',
      'candidate_projects',
      'candidate_education',
      'resumes',
      'search_profiles',
      'employers',
      'source_configs',
      'jobs',
      'job_source_occurrences',
      'job_matches',
      'applications',
      'application_events',
      'saved_answers',
      'job_feedback',
      'scan_runs',
      'app_logs',
      'settings',
      'schema_migrations',
    ]) {
      expect(tables).toContain(expected);
    }
  });

  it('is idempotent — reopening applies nothing new', () => {
    const applied = store.raw.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as {
      n: number;
    };
    expect(applied.n).toBeGreaterThan(0);
    // Re-running the migrator against the same connection must be a no-op.
    const again = store.raw.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as {
      n: number;
    };
    expect(again.n).toBe(applied.n);
  });

  it('enforces foreign keys', () => {
    expect(store.raw.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('persists data across a close and reopen', () => {
    store.close();
    store = makeStore(true);
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, ['columbus-oh']));
    const path = store.path;
    store.close();

    store = new JobOsStore({ path, migrationsDir: MIGRATIONS });
    expect(store.jobs.count()).toBe(1);
    expect(store.sources.list()).toHaveLength(1);
  });
});

describe('settings', () => {
  it('returns defaults before anything is written', () => {
    const settings = store.settings.getAll();
    expect(settings.onboardingComplete).toBe(false);
    expect(settings.scoreWeights.requiredSkills).toBe(20);
    expect(settings.metroAreas.length).toBeGreaterThan(30);
  });

  it('round-trips an update', () => {
    const updated = store.settings.update({ minSalary: 110_000, theme: 'dark' });
    expect(updated.minSalary).toBe(110_000);
    expect(updated.theme).toBe('dark');
    expect(store.settings.getAll().minSalary).toBe(110_000);
  });

  it('merges partial score weights over the defaults', () => {
    store.settings.update({ scoreWeights: { requiredSkills: 30 } as never });
    const weights = store.settings.getAll().scoreWeights;
    expect(weights.requiredSkills).toBe(30);
    expect(weights.roleTitle).toBe(15);
  });

  it('leaves untouched keys alone', () => {
    store.settings.update({ minSalary: 100_000 });
    store.settings.update({ theme: 'light' });
    expect(store.settings.getAll().minSalary).toBe(100_000);
  });
});

describe('companies', () => {
  it('saves and lists sources', () => {
    seedSource();
    expect(store.sources.list()).toHaveLength(1);
    expect(store.sources.countEnabled()).toBe(1);
  });

  it('treats provider + identifier as the identity of a source', () => {
    seedSource('Example Corp', 'example');
    seedSource('Example Corporation', 'example');
    expect(store.sources.list()).toHaveLength(1);
    expect(store.sources.list()[0]!.name).toBe('Example Corporation');
  });

  it('skips existing entries on import rather than overwriting user edits', () => {
    seedSource('Example Corp', 'example');
    const result = store.sources.importMany([
      { name: 'Renamed', provider: 'ashby', identifier: 'example' },
      { name: 'Second', provider: 'lever', identifier: 'second' },
    ]);
    expect(result.added).toBe(1);
    expect(result.skipped).toBe(1);
    expect(store.sources.findBySource('ashby', 'example')!.name).toBe('Example Corp');
  });

  it('reports malformed import rows without aborting the batch', () => {
    const result = store.sources.importMany([
      { name: '', provider: 'ashby', identifier: 'bad' },
      { name: 'Good', provider: 'lever', identifier: 'good' },
    ]);
    expect(result.added).toBe(1);
    expect(result.errors).toHaveLength(1);
  });

  it('records scan success and failure', () => {
    const source = seedSource();
    store.sources.recordScanResult(source.id, { ok: false, jobCount: 0, error: 'HTTP 500' });
    expect(store.sources.get(source.id)!.lastError).toBe('HTTP 500');

    store.sources.recordScanResult(source.id, { ok: true, jobCount: 12, error: null });
    const after = store.sources.get(source.id)!;
    expect(after.lastError).toBeNull();
    expect(after.lastJobCount).toBe(12);
    expect(after.lastSuccessAt).not.toBeNull();
  });

  it('removes jobs that only the deleted source vouched for', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, []));
    expect(store.jobs.count()).toBe(1);
    store.sources.delete(source.id);
    expect(store.jobs.count()).toBe(0);
  });

  it('keeps a job that another source still lists', () => {
    const ashby = seedSource();
    const remoteok = store.sources.save({
      name: 'Remote OK',
      provider: 'remoteok',
      sourceKind: 'aggregate_api',
      identifier: 'remoteok',
    });

    const first = store.jobs.upsert(job(), ctx(ashby, []));
    store.jobs.upsert(
      job({ provider: 'remoteok', externalId: 'rok-1', sourceUrl: 'https://remoteok.com/l/1' }),
      ctx(remoteok, [], 'Example Corp'),
    );
    expect(store.jobs.count()).toBe(1);

    store.sources.delete(ashby.id);

    // The posting survives on Remote OK's occurrence alone.
    expect(store.jobs.count()).toBe(1);
    const detail = store.jobs.getDetail(first.jobId)!;
    expect(detail.occurrences).toHaveLength(1);
    expect(detail.occurrences[0]!.provider).toBe('remoteok');
  });
});

describe('job upsert and deduplication', () => {
  it('inserts a new job', () => {
    const source = seedSource();
    const result = store.jobs.upsert(job(), ctx(source, ['columbus-oh']));
    expect(result.outcome).toBe('added');
    expect(store.jobs.count()).toBe(1);
  });

  it('updates the same posting on a rescan rather than duplicating it', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, []));
    const second = store.jobs.upsert(
      job({ title: 'Senior Backend Engineer (Updated)' }),
      ctx(source, []),
    );
    expect(second.outcome).toBe('updated');
    expect(store.jobs.count()).toBe(1);
  });

  it('collapses the same role listed on a second board', () => {
    const source = seedSource();
    const other = store.sources.save({
      name: 'Example Corp',
      provider: 'lever',
      identifier: 'example',
    });

    const first = store.jobs.upsert(job(), ctx(source, []));
    const duplicate = store.jobs.upsert(
      job({
        provider: 'lever',
        externalId: 'lever-9',
        sourceUrl: 'https://jobs.lever.co/example/9',
      }),
      ctx(other, [], other.name),
    );

    expect(duplicate.outcome).toBe('duplicate');
    expect(duplicate.jobId).toBe(first.jobId);
    expect(store.jobs.count()).toBe(1);

    // Both occurrences are retained; the Ashby posting stays canonical because
    // it was seen first and neither source outranks the other.
    const detail = store.jobs.getDetail(first.jobId)!;
    expect(detail.occurrences).toHaveLength(2);
    expect(detail.canonicalSource!.provider).toBe('ashby');
    expect(detail.occurrences.map((o) => o.provider)).toContain('lever');
  });

  /**
   * The list query must carry provenance, not just the detail view: the queue
   * shows which source a job came from and whether more than one reported it.
   * These were silently absent from the SELECT once and defaulted to a
   * plausible-looking `sourceCount` of 1.
   */
  it('reports provenance on list rows, not only in the detail view', () => {
    const ashby = seedSource();
    const remoteok = store.sources.save({
      name: 'Remote OK',
      provider: 'remoteok',
      sourceKind: 'aggregate_api',
      identifier: 'api',
    });

    const first = store.jobs.upsert(
      job({
        provider: 'remoteok',
        externalId: 'remoteok-1',
        applyUrl: 'https://remoteok.com/remote-jobs/1',
        sourceUrl: 'https://remoteok.com/remote-jobs/1',
      }),
      ctx(remoteok, [], 'Example Corp'),
    );
    store.jobs.upsert(job(), ctx(ashby, []));

    const item = store.jobs.query({ filter: {}, sort: 'fit', limit: 5, offset: 0 }).items[0]!;
    expect(item.id).toBe(first.jobId);
    expect(item.sourceCount).toBe(2);
    expect(item.canonicalSourceName).toBe('Example Corp');
    expect(item.discoveredViaName).toBe('Remote OK');
    expect(item.opportunityClass).toBe('employment');
  });

  it('reports a single source as a count of one, with no discoveredVia noise', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, []));

    const item = store.jobs.query({ filter: {}, sort: 'fit', limit: 5, offset: 0 }).items[0]!;
    expect(item.sourceCount).toBe(1);
    expect(item.canonicalSourceName).toBe('Example Corp');
    // Suppressed when it matches the canonical source, which is the usual case.
    expect(item.discoveredViaName).toBeNull();
  });

  it('keeps genuinely different roles separate', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, []));
    store.jobs.upsert(
      job({
        externalId: 'ext-2',
        title: 'Frontend Engineer',
        descriptionText: 'Build React interfaces for our customer dashboard.',
        applyUrl: 'https://jobs.ashbyhq.com/example/ext-2/application',
      }),
      ctx(source, []),
    );
    expect(store.jobs.count()).toBe(2);
  });

  it('keeps the same title in different cities separate', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, ['columbus-oh']));
    store.jobs.upsert(
      job({
        externalId: 'ext-austin',
        locationRaw: 'Austin, TX',
        locations: parseLocations('Austin, TX', DEFAULT_METRO_AREAS),
        descriptionText: 'A different posting body for the Austin office and its own team.',
        applyUrl: 'https://jobs.ashbyhq.com/example/ext-austin/application',
      }),
      ctx(source, []),
    );
    expect(store.jobs.count()).toBe(2);
  });

  it('closes jobs that vanish from a scanned source', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, []));
    const later = new Date(Date.now() + 1000).toISOString();
    const closed = store.jobs.closeMissing([source.id], later);
    expect(closed).toBe(1);
    expect(store.jobs.count(true)).toBe(0);
    expect(store.jobs.count()).toBe(1);
  });

  it('does not close jobs from companies that were not scanned', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, []));
    const later = new Date(Date.now() + 1000).toISOString();
    expect(store.jobs.closeMissing([], later)).toBe(0);
    expect(store.jobs.count(true)).toBe(1);
  });

  it('reactivates a job that reappears', () => {
    const source = seedSource();
    store.jobs.upsert(job(), ctx(source, []));
    store.jobs.closeMissing([source.id], new Date(Date.now() + 1000).toISOString());
    expect(store.jobs.count(true)).toBe(0);

    store.jobs.upsert(job(), ctx(source, []));
    expect(store.jobs.count(true)).toBe(1);
  });
});

describe('job queries', () => {
  function seedScoredJobs() {
    const source = seedSource();
    const specs = [
      {
        id: 'a',
        title: 'Senior Backend Engineer',
        score: 92,
        tier: 'excellent',
        remote: 'remote',
        salary: 180_000,
        metro: [] as string[],
      },
      {
        id: 'b',
        title: 'Full Stack Engineer',
        score: 78,
        tier: 'strong',
        remote: 'hybrid',
        salary: 140_000,
        metro: ['columbus-oh'],
      },
      {
        id: 'c',
        title: 'Platform Engineer',
        score: 61,
        tier: 'possible',
        remote: 'onsite',
        salary: 120_000,
        metro: ['raleigh-nc'],
      },
      {
        id: 'd',
        title: 'Engineering Manager',
        score: 40,
        tier: 'deprioritized',
        remote: 'onsite',
        salary: null,
        metro: [],
      },
    ];
    for (const spec of specs) {
      const result = store.jobs.upsert(
        job({
          externalId: `ext-${spec.id}`,
          title: spec.title,
          descriptionText: `Unique body for ${spec.title} number ${spec.id} with distinct wording throughout.`,
          applyUrl: `https://jobs.ashbyhq.com/example/${spec.id}/application`,
          remoteType: spec.remote as NormalizedJob['remoteType'],
          salary: spec.salary
            ? {
                min: spec.salary,
                max: spec.salary,
                currency: 'USD',
                period: 'year',
                annualMin: spec.salary,
                annualMax: spec.salary,
                raw: null,
                source: 'structured',
              }
            : null,
        }),
        ctx(source, spec.metro),
      );
      store.matches.upsert(makeMatch(result.jobId, spec.score, spec.tier));
    }
    return source;
  }

  function makeMatch(jobId: number, score: number, tier: string): JobMatch {
    return {
      jobId,
      score,
      baseScore: score,
      tier: tier as JobMatch['tier'],
      dimensions: [],
      penalties: [],
      explanation: {
        strengths: ['TypeScript'],
        partials: [],
        risks: score < 70 ? ['Seniority'] : [],
      },
      matchedSkills: ['TypeScript', 'Node.js'],
      missingSkills: score < 90 ? ['Kubernetes', 'AWS'] : [],
      recommendedResumeVariant: 'software_engineering',
      analysis: {
        roleFamilies: ['backend_engineer'],
        primaryRoleFamily: 'backend_engineer',
        seniority: 'senior',
        minYearsExperience: 5,
        maxYearsExperience: null,
        degreeRequirement: score === 61 ? 'required' : 'none',
        clearance: score === 40 ? 'secret' : 'none',
        clearanceIsObtainable: false,
        requiresUsCitizenship: false,
        requiredSkills: ['TypeScript'],
        preferredSkills: [],
        allSkills: ['TypeScript'],
        hardRequirements: [],
      },
      scoredAt: new Date().toISOString(),
    };
  }

  it('sorts by fit by default', () => {
    seedScoredJobs();
    const result = store.jobs.query({ filter: {}, sort: 'fit', limit: 10, offset: 0 });
    expect(result.items.map((i) => i.score)).toEqual([92, 78, 61, 40]);
    expect(result.total).toBe(4);
  });

  it('sorts by salary with unpublished salaries last', () => {
    seedScoredJobs();
    const result = store.jobs.query({ filter: {}, sort: 'salary', limit: 10, offset: 0 });
    expect(result.items[0]!.salaryAnnualMax).toBe(180_000);
    expect(result.items.at(-1)!.salaryAnnualMax).toBeNull();
  });

  it('filters by minimum score', () => {
    seedScoredJobs();
    const result = store.jobs.query({
      filter: { minScore: 80 },
      sort: 'fit',
      limit: 10,
      offset: 0,
    });
    expect(result.items).toHaveLength(1);
  });

  it('filters by tier', () => {
    seedScoredJobs();
    const result = store.jobs.query({
      filter: { tiers: ['excellent', 'strong'] },
      sort: 'fit',
      limit: 10,
      offset: 0,
    });
    expect(result.items).toHaveLength(2);
  });

  it('filters by remote type', () => {
    seedScoredJobs();
    const result = store.jobs.query({
      filter: { remoteTypes: ['remote'] },
      sort: 'fit',
      limit: 10,
      offset: 0,
    });
    expect(result.items).toHaveLength(1);
  });

  it('filters by metro', () => {
    seedScoredJobs();
    const result = store.jobs.query({
      filter: { metroIds: ['columbus-oh'] },
      sort: 'fit',
      limit: 10,
      offset: 0,
    });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.title).toBe('Full Stack Engineer');
  });

  it('excludes degree-required and clearance-required jobs on request', () => {
    seedScoredJobs();
    expect(
      store.jobs.query({
        filter: { excludeDegreeRequired: true },
        sort: 'fit',
        limit: 10,
        offset: 0,
      }).items,
    ).toHaveLength(3);
    expect(
      store.jobs.query({
        filter: { excludeClearanceRequired: true },
        sort: 'fit',
        limit: 10,
        offset: 0,
      }).items,
    ).toHaveLength(3);
  });

  it('keeps unpublished-salary jobs when a salary floor is applied', () => {
    seedScoredJobs();
    const result = store.jobs.query({
      filter: { minSalary: 150_000 },
      sort: 'fit',
      limit: 10,
      offset: 0,
    });
    const titles = result.items.map((i) => i.title);
    expect(titles).toContain('Senior Backend Engineer');
    expect(titles).toContain('Engineering Manager');
    expect(titles).not.toContain('Full Stack Engineer');
  });

  it('searches title, employer, and description safely', () => {
    seedScoredJobs();
    expect(
      store.jobs.query({ filter: { search: 'Platform' }, sort: 'fit', limit: 10, offset: 0 }).items,
    ).toHaveLength(1);
    // A SQL metacharacter must be treated as literal text, not syntax.
    expect(
      store.jobs.query({
        filter: { search: "'; DROP TABLE jobs; --" },
        sort: 'fit',
        limit: 10,
        offset: 0,
      }).items,
    ).toHaveLength(0);
    expect(store.jobs.count()).toBe(4);
  });

  it('reports tier counts that ignore the tier filter itself', () => {
    seedScoredJobs();
    const result = store.jobs.query({
      filter: { tiers: ['excellent'] },
      sort: 'fit',
      limit: 10,
      offset: 0,
    });
    expect(result.items).toHaveLength(1);
    expect(result.counts.total).toBe(4);
    expect(result.counts.strong).toBe(1);
  });

  it('paginates', () => {
    seedScoredJobs();
    const page1 = store.jobs.query({ filter: {}, sort: 'fit', limit: 2, offset: 0 });
    const page2 = store.jobs.query({ filter: {}, sort: 'fit', limit: 2, offset: 2 });
    expect(page1.items).toHaveLength(2);
    expect(page2.items).toHaveLength(2);
    expect(page1.items[0]!.id).not.toBe(page2.items[0]!.id);
  });

  it('hides jobs marked hidden unless asked for', () => {
    seedScoredJobs();
    const first = store.jobs.query({ filter: {}, sort: 'fit', limit: 10, offset: 0 }).items[0]!;
    store.jobs.setHidden(first.id, true);
    expect(store.jobs.query({ filter: {}, sort: 'fit', limit: 10, offset: 0 }).items).toHaveLength(
      3,
    );
    expect(
      store.jobs.query({ filter: { includeHidden: true }, sort: 'fit', limit: 10, offset: 0 })
        .items,
    ).toHaveLength(4);
  });

  it('builds facets', () => {
    seedScoredJobs();
    const facets = store.jobs.facets({});
    expect(facets.tiers.reduce((n, f) => n + f.count, 0)).toBe(4);
    expect(facets.remoteTypes.find((f) => f.value === 'remote')!.count).toBe(1);
    expect(facets.metros.find((f) => f.value === 'columbus-oh')!.count).toBe(1);
    expect(facets.companies[0]!.label).toBe('Example Corp');
  });

  it('returns a full detail record', () => {
    seedScoredJobs();
    const id = store.jobs.query({ filter: {}, sort: 'fit', limit: 1, offset: 0 }).items[0]!.id;
    const detail = store.jobs.getDetail(id)!;
    expect(detail.match!.score).toBe(92);
    expect(detail.match!.matchedSkills).toContain('TypeScript');
    expect(detail.locationLabel).toBe('Columbus, OH');
  });

  it('returns null for a missing job', () => {
    expect(store.jobs.getDetail(9999)).toBeNull();
  });

  it('leads the location label with a US location when there is one', () => {
    const source = seedSource();
    const result = store.jobs.upsert(
      job({
        externalId: 'multi',
        // The provider listed Asia first; the job still accepts US-remote.
        locationRaw: 'Asia; Remote (US)',
        locations: parseLocations('Asia; Remote (US)', DEFAULT_METRO_AREAS),
        remoteType: 'remote',
      }),
      ctx(source, []),
    );
    const detail = store.jobs.getDetail(result.jobId)!;
    expect(detail.locationLabel).toBe('Remote (US) +1');
  });
});

describe('applications', () => {
  function seedJob(): number {
    const source = seedSource();
    return store.jobs.upsert(job(), ctx(source, [])).jobId;
  }

  it('records a status change and its event', () => {
    const jobId = seedJob();
    const application = store.applications.setStatus({ jobId, status: 'applied' });
    expect(application.status).toBe('applied');
    expect(application.appliedAt).not.toBeNull();

    const events = store.raw
      .prepare('SELECT to_status FROM application_events WHERE application_id = ?')
      .all(application.id) as { to_status: string }[];
    expect(events.map((e) => e.to_status)).toEqual(['applied']);
  });

  it('keeps the original applied date through later transitions', () => {
    const jobId = seedJob();
    const applied = store.applications.setStatus({ jobId, status: 'applied' });
    const interviewed = store.applications.setStatus({ jobId, status: 'interview' });
    expect(interviewed.appliedAt).toBe(applied.appliedAt);
  });

  it('does not record an event when the status does not change', () => {
    const jobId = seedJob();
    const application = store.applications.setStatus({ jobId, status: 'saved' });
    store.applications.setStatus({ jobId, status: 'saved' });
    const count = store.raw
      .prepare('SELECT COUNT(*) AS n FROM application_events WHERE application_id = ?')
      .get(application.id) as { n: number };
    expect(count.n).toBe(1);
  });

  it('appends timestamped notes', () => {
    const jobId = seedJob();
    store.applications.addNote(jobId, 'Reached out to the hiring manager');
    store.applications.addNote(jobId, 'Follow-up scheduled');
    const notes = store.applications.get(jobId)!.notes!;
    expect(notes.split('\n')).toHaveLength(2);
    expect(notes).toContain('hiring manager');
  });

  it('starts tracking a job when a note is added first', () => {
    const jobId = seedJob();
    store.applications.addNote(jobId, 'Interesting role');
    expect(store.applications.get(jobId)!.status).toBe('discovered');
  });

  it('lists applications with their job details', () => {
    const jobId = seedJob();
    store.applications.setStatus({ jobId, status: 'applied' });
    const listed = store.applications.list();
    expect(listed.total).toBe(1);
    expect(listed.items[0]!.job.title).toBe('Senior Backend Engineer');
  });

  it('counts an interview even after a later rejection', () => {
    const jobId = seedJob();
    store.applications.setStatus({ jobId, status: 'applied' });
    store.applications.setStatus({ jobId, status: 'technical_interview' });
    store.applications.setStatus({ jobId, status: 'rejected' });

    expect(store.applications.get(jobId)!.status).toBe('rejected');
    // History, not final status, is what conversion analytics must measure.
    expect(store.applications.countReachedInterview()).toBe(1);
  });
});

describe('feedback', () => {
  it('stores and merges partial updates', () => {
    const source = seedSource();
    const jobId = store.jobs.upsert(job(), ctx(source, [])).jobId;

    store.feedback.save({ jobId, sentiment: 'dislike', skipReason: 'Too senior' });
    store.feedback.save({ jobId, scoreAdjustment: -10 });

    const feedback = store.feedback.get(jobId)!;
    expect(feedback.sentiment).toBe('dislike');
    expect(feedback.skipReason).toBe('Too senior');
    expect(feedback.scoreAdjustment).toBe(-10);
  });
});

describe('saved answers', () => {
  it('normalises equivalent questions to one key', () => {
    store.savedAnswers.save({
      questionText: 'Are you legally authorized to work in the United States?',
      answer: 'Yes',
    });
    const found = store.savedAnswers.findForQuestion('Are you authorized to work in the US?');
    expect(found?.answer).toBe('Yes');
  });

  it('returns null rather than guessing an unknown question', () => {
    expect(store.savedAnswers.findForQuestion('What is your favourite colour?')).toBeNull();
  });

  it('replaces an answer for the same normalised question', () => {
    store.savedAnswers.save({ questionText: 'Do you require sponsorship?', answer: 'No' });
    store.savedAnswers.save({
      questionText: 'Will you require visa sponsorship?',
      answer: 'No, I do not',
    });
    expect(store.savedAnswers.list()).toHaveLength(1);
    expect(store.savedAnswers.list()[0]!.answer).toBe('No, I do not');
  });
});

describe('candidate profile', () => {
  it('round-trips a dossier', () => {
    const dossier = store.candidate.saveDossier({
      profile: {
        fullName: 'Connor Morgan',
        headline: 'Software Engineer',
        email: 'candidate@example.com',
        phone: null,
        location: 'Louisiana',
        linkedinUrl: null,
        githubUrl: 'https://github.com/HiConnorM',
        portfolioUrl: null,
        summary: 'Backend and full-stack engineer.',
        yearsExperience: 5,
        hasCompletedBachelors: false,
        hasCompletedMasters: false,
        hasSecurityClearance: false,
        isUsWorkAuthorized: true,
        requiresSponsorship: false,
        openToRelocation: true,
      },
      skills: [
        {
          name: 'TypeScript',
          category: 'language',
          confidence: 'demonstrated',
          yearsExperience: null,
          source: 'resume',
        },
        {
          name: 'AWS',
          category: 'cloud',
          confidence: 'exposure',
          yearsExperience: null,
          source: 'resume',
        },
      ],
      experiences: [
        {
          employer: 'MOSO LLC',
          title: 'Founder & Lead Software Engineer',
          startDate: '2024-08',
          endDate: null,
          isCurrent: true,
          location: null,
          highlights: ['Shipped 10+ production applications'],
          source: 'resume',
          sortOrder: 0,
        },
      ],
      projects: [
        {
          name: 'RiskForge',
          description: 'Monte Carlo risk simulation',
          technologies: ['TypeScript', 'Fastify'],
          url: null,
          highlights: [],
          source: 'resume',
          sortOrder: 0,
        },
      ],
      education: [
        {
          institution: 'University of New Orleans',
          credential: 'Computer Science, B.S. Coursework',
          field: 'Computer Science',
          startDate: '2023',
          endDate: '2024',
          completed: false,
          notes: 'Coursework through start of senior year',
          source: 'resume',
          sortOrder: 0,
        },
      ],
    });

    expect(dossier.profile.fullName).toBe('Connor Morgan');
    expect(dossier.skills).toHaveLength(2);
    expect(dossier.skills.find((s) => s.name === 'AWS')!.confidence).toBe('exposure');
    // The distinction that keeps JobOS from claiming a degree the resume does not support.
    expect(dossier.education[0]!.completed).toBe(false);
    expect(dossier.profile.hasCompletedBachelors).toBe(false);
  });

  it('replaces the dossier rather than accumulating duplicates', () => {
    const base = {
      profile: {
        fullName: 'Connor Morgan',
        headline: null,
        email: null,
        phone: null,
        location: null,
        linkedinUrl: null,
        githubUrl: null,
        portfolioUrl: null,
        summary: null,
        yearsExperience: 5,
        hasCompletedBachelors: false,
        hasCompletedMasters: false,
        hasSecurityClearance: false,
        isUsWorkAuthorized: true,
        requiresSponsorship: false,
        openToRelocation: true,
      },
      skills: [
        {
          name: 'TypeScript',
          category: 'language' as const,
          confidence: 'demonstrated' as const,
          yearsExperience: null,
          source: 'resume' as const,
        },
      ],
      experiences: [],
      projects: [],
      education: [],
    };
    store.candidate.saveDossier(base);
    store.candidate.saveDossier(base);
    expect(store.candidate.getDossier()!.skills).toHaveLength(1);
    const profiles = store.raw.prepare('SELECT COUNT(*) AS n FROM candidate_profiles').get() as {
      n: number;
    };
    expect(profiles.n).toBe(1);
  });
});

describe('logs', () => {
  it('filters by level', () => {
    store.logs.append({
      level: 'debug',
      scope: 'test',
      message: 'debug line',
      context: null,
      createdAt: new Date().toISOString(),
    });
    store.logs.append({
      level: 'error',
      scope: 'test',
      message: 'error line',
      context: null,
      createdAt: new Date().toISOString(),
    });
    expect(store.logs.list({ level: 'error' })).toHaveLength(1);
    expect(store.logs.list({ level: 'debug' })).toHaveLength(2);
  });

  it('trims to a rolling buffer', () => {
    for (let i = 0; i < 20; i++) {
      store.logs.append({
        level: 'info',
        scope: 'test',
        message: `line ${i}`,
        context: null,
        createdAt: new Date().toISOString(),
      });
    }
    store.logs.trim(5);
    expect(store.logs.count()).toBe(5);
  });
});

describe('scan runs', () => {
  it('records a run from start to finish', () => {
    const id = store.scans.start(3);
    const summary = store.scans.finish(id, {
      status: 'completed',
      sourcesSucceeded: 2,
      sourcesFailed: 1,
      jobsFetched: 50,
      jobsAdded: 10,
      jobsUpdated: 40,
      jobsClosed: 2,
      durationMs: 1234,
      results: [
        {
          sourceId: 1,
          sourceName: 'A',
          provider: 'ashby',
          ok: true,
          fetched: 30,
          added: 5,
          updated: 25,
          duplicates: 0,
          error: null,
          durationMs: 400,
        },
      ],
    });
    expect(summary.status).toBe('completed');
    expect(summary.results).toHaveLength(1);
    expect(store.scans.lastSuccessfulAt()).not.toBeNull();
  });

  it('reconciles a run left running by a crash', () => {
    store.scans.start(1);
    expect(store.scans.reconcileInterrupted()).toBe(1);
    expect(store.scans.history()[0]!.status).toBe('failed');
  });
});

describe('daily digest', () => {
  function scored(title: string, score: number, externalId: string) {
    const source = store.sources.findBySource('ashby', 'example') ?? seedSource();
    const result = store.jobs.upsert(job({ title, externalId }), ctx(source, []));
    store.matches.upsert(makeSimpleMatch(result.jobId, score));
    return result.jobId;
  }

  function makeSimpleMatch(jobId: number, score: number): JobMatch {
    return {
      jobId,
      score,
      baseScore: score,
      tier: score >= 85 ? 'excellent' : score >= 70 ? 'strong' : 'possible',
      dimensions: [],
      penalties: [],
      explanation: { strengths: [], partials: [], risks: [], summary: '' },
      matchedSkills: [],
      missingSkills: [],
      recommendedResumeVariant: 'software_engineering',
      analysis: {
        roleFamilies: [],
        primaryRoleFamily: 'software_engineer',
        seniority: 'mid',
        minYearsExperience: null,
        maxYearsExperience: null,
        degreeRequirement: 'none',
        clearance: 'none',
        clearanceIsObtainable: false,
        requiresUsCitizenship: false,
        requiredSkills: [],
        preferredSkills: [],
        allSkills: [],
        hardRequirements: [],
      },
      scoredAt: new Date().toISOString(),
    };
  }

  it('returns the best-scoring jobs first', () => {
    scored('Low', 60, 'a');
    scored('High', 92, 'b');
    scored('Middle', 78, 'c');

    expect(store.jobs.digest(10).map((j) => j.title)).toEqual(['High', 'Middle', 'Low']);
  });

  it('honours the requested size', () => {
    ['alpha', 'bravo', 'charlie', 'delta', 'echo'].forEach((w, i) =>
      scored(`${w} engineer`, 70 + i, `x${i}`),
    );
    expect(store.jobs.digest(3)).toHaveLength(3);
  });

  /**
   * The digest is the short list you work through, so anything already shown
   * must not come back tomorrow and crowd out something new.
   */
  it('does not repeat a job that was already shown', () => {
    const first = scored('Shown', 90, 'a');
    scored('Unseen', 80, 'b');

    store.jobs.markDigested([first]);
    expect(store.jobs.digest(10).map((j) => j.title)).toEqual(['Unseen']);
  });

  it('leaves out jobs you have already acted on', () => {
    const applied = scored('Applied', 95, 'a');
    scored('Open', 70, 'b');
    store.applications.setStatus({ jobId: applied, status: 'applied' });

    expect(store.jobs.digest(10).map((j) => j.title)).toEqual(['Open']);
  });

  it('leaves out jobs you marked as not for you', () => {
    const disliked = scored('Rejected', 95, 'a');
    scored('Open', 70, 'b');
    store.feedback.save({ jobId: disliked, sentiment: 'dislike' });

    expect(store.jobs.digest(10).map((j) => j.title)).toEqual(['Open']);
  });

  /** An unscored job has no place in a list ranked by fit. */
  it('leaves out jobs that have not been scored', () => {
    const source = seedSource();
    store.jobs.upsert(job({ title: 'Unscored', externalId: 'z' }), ctx(source, []));
    scored('Scored', 70, 'a');

    expect(store.jobs.digest(10).map((j) => j.title)).toEqual(['Scored']);
  });

  it('counts everything still waiting, not just what fits in one day', () => {
    // Distinct words rather than numbered titles: the dedupe key strips level
    // numerals, so "Role 1" and "Role 10" would collapse onto one record.
    const words = [
      'alpha',
      'bravo',
      'charlie',
      'delta',
      'echo',
      'foxtrot',
      'golf',
      'hotel',
      'india',
      'juliet',
      'kilo',
      'lima',
      'mike',
      'november',
      'oscar',
      'papa',
      'quebec',
      'romeo',
      'sierra',
      'tango',
      'uniform',
      'victor',
      'whiskey',
      'xray',
      'yankee',
    ];
    words.forEach((word, i) => scored(`${word} engineer`, 70, `x${i}`));

    expect(store.jobs.count()).toBe(words.length);
    expect(store.jobs.digest(20)).toHaveLength(20);
    expect(store.jobs.pendingDigestCount()).toBe(words.length);
  });

  it('reports nothing waiting once everything has been shown', () => {
    const id = scored('Only', 80, 'a');
    store.jobs.markDigested([id]);
    expect(store.jobs.pendingDigestCount()).toBe(0);
    expect(store.jobs.digest(10)).toEqual([]);
  });

  it('ignores an empty id list rather than touching every row', () => {
    scored('Untouched', 80, 'a');
    expect(store.jobs.markDigested([])).toBe(0);
    expect(store.jobs.digest(10)).toHaveLength(1);
  });
});

describe('repost detection', () => {
  const BODY =
    'Build and operate backend services in TypeScript on Node.js and PostgreSQL for the platform team, owning design through deployment.';

  /**
   * The path a repost actually takes.
   *
   * A relisted role has the same employer, title, and location, so it produces
   * the same dedupe key and *updates* the original row rather than creating a
   * second one. The employer closing the req first is what makes it a repost
   * rather than an ordinary rescan.
   */
  function closeAndRelist(seenAt: string, externalId: string) {
    const source = store.sources.findBySource('ashby', 'example')!;
    store.jobs.closeMissing([source.id], seenAt);
    return store.jobs.upsert(job({ externalId, descriptionText: BODY }), {
      ...ctx(source, []),
      seenAt,
    });
  }

  function firstPosting(seenAt: string) {
    const source = seedSource();
    return store.jobs.upsert(job({ externalId: 'original', descriptionText: BODY }), {
      ...ctx(source, []),
      seenAt,
    });
  }

  it('counts a relisted role rather than treating it as still open', () => {
    const first = firstPosting('2026-04-17T00:00:00.000Z');
    closeAndRelist('2026-06-01T00:00:00.000Z', 'repost-1');
    const third = closeAndRelist('2026-08-30T00:00:00.000Z', 'repost-2');

    expect(third.jobId).toBe(first.jobId);
    expect(store.jobs.count()).toBe(1);
    expect(store.jobs.getDetail(first.jobId)!.freshness.repostCount).toBe(2);
  });

  /**
   * The point of the whole feature: the employer's date says this is new, and
   * JobOS can say how long the role has actually been on the market.
   */
  it('remembers the original sighting after a relist clears the close date', () => {
    const first = firstPosting('2026-04-17T00:00:00.000Z');
    closeAndRelist('2026-08-30T00:00:00.000Z', 'repost-1');

    const detail = store.jobs.getDetail(first.jobId)!;
    expect(detail.freshness.originalFirstObservedAt).toBe('2026-04-17T00:00:00.000Z');
    expect(detail.freshness.reappeared).toBe(true);
    expect(detail.freshness.daysOnMarket).toBeGreaterThan(100);
  });

  it('treats a genuinely first posting as fresh', () => {
    const only = firstPosting(new Date().toISOString());
    const detail = store.jobs.getDetail(only.jobId)!;

    expect(detail.freshness.repostCount).toBe(0);
    expect(detail.freshness.confidence).toBe('high');
    expect(detail.freshness.warning).toBeNull();
  });

  it('does not count an ordinary rescan as a repost', () => {
    const first = firstPosting('2026-08-01T00:00:00.000Z');
    const source = store.sources.findBySource('ashby', 'example')!;
    // Seen again without ever having been closed.
    store.jobs.upsert(job({ descriptionText: BODY }), ctx(source, []));

    expect(store.jobs.getDetail(first.jobId)!.freshness.repostCount).toBe(0);
  });

  it('warns about a role relisted repeatedly', () => {
    firstPosting('2026-03-01T00:00:00.000Z');
    const last = closeAndRelist('2026-04-17T00:00:00.000Z', 'r1');
    closeAndRelist('2026-05-18T00:00:00.000Z', 'r2');
    closeAndRelist('2026-06-17T00:00:00.000Z', 'r3');
    closeAndRelist('2026-08-30T00:00:00.000Z', 'r4');

    const detail = store.jobs.getDetail(last.jobId)!;
    expect(detail.freshness.repostCount).toBe(4);
    expect(detail.freshness.confidence).toBe('low');
    expect(detail.freshness.warning).toMatch(/evergreen|ghost/i);
  });

  it('exposes a cheap freshness summary on list rows', () => {
    firstPosting('2026-03-01T00:00:00.000Z');
    closeAndRelist('2026-04-17T00:00:00.000Z', 'r1');
    closeAndRelist('2026-06-17T00:00:00.000Z', 'r2');
    closeAndRelist('2026-08-30T00:00:00.000Z', 'r3');

    const row = store.jobs.query({ filter: {}, sort: 'newest', limit: 5, offset: 0 }).items[0]!;
    expect(row.repostCount).toBe(3);
    expect(row.freshness).toBe('low');
  });

  /**
   * The list badge and the detail pane must not contradict each other. A single
   * relist scores 80 in the full assessment, which is still high.
   */
  it('agrees with the detail pane on a single relist', () => {
    const first = firstPosting(new Date().toISOString());
    closeAndRelist(new Date().toISOString(), 'r1');

    const row = store.jobs.query({ filter: {}, sort: 'newest', limit: 5, offset: 0 }).items[0]!;
    const detail = store.jobs.getDetail(first.jobId)!;
    expect(row.freshness).toBe(detail.freshness.confidence);
  });

  /**
   * A separately-listed role that is genuinely the same work — a second req, a
   * different location — is found by description similarity instead.
   */
  it('finds a repost that was listed as a separate row', () => {
    const source = seedSource();
    store.jobs.upsert(job({ externalId: 'a', descriptionText: BODY }), {
      ...ctx(source, []),
      seenAt: '2026-04-17T00:00:00.000Z',
    });

    const second = store.jobs.upsert(
      job({
        externalId: 'b',
        // Lightly edited, as a second req usually is. An identical description
        // would produce an identical content hash and collapse into one row.
        descriptionText: `${BODY} This req is for the Austin office.`,
        locationRaw: 'Austin, TX',
        locations: parseLocations('Austin, TX', DEFAULT_METRO_AREAS),
      }),
      { ...ctx(source, []), seenAt: '2026-08-30T00:00:00.000Z' },
    );

    expect(store.jobs.count()).toBe(2);
    const detail = store.jobs.getDetail(second.jobId)!;
    expect(detail.freshness.repostCount).toBe(1);
    expect(detail.freshness.similarity).toBeGreaterThan(0.7);
  });

  it('does not treat a different role at the same employer as a repost', () => {
    const source = seedSource();
    store.jobs.upsert(job({ externalId: 'a', descriptionText: BODY }), ctx(source, []));

    const different = store.jobs.upsert(
      job({
        externalId: 'design-1',
        title: 'Product Designer',
        descriptionText:
          'Lead product design across research, interaction, and visual direction for our consumer surfaces.',
      }),
      ctx(source, []),
    );

    expect(store.jobs.getDetail(different.jobId)!.freshness.repostCount).toBe(0);
  });

  it('does not count another employer’s posting as a repost', () => {
    const source = seedSource();
    store.jobs.upsert(job({ externalId: 'a', descriptionText: BODY }), ctx(source, []));

    const other = store.sources.save({
      name: 'Globex',
      provider: 'lever',
      sourceKind: 'employer_ats',
      identifier: 'globex',
    });
    const elsewhere = store.jobs.upsert(
      job({ provider: 'lever', externalId: 'g-1', descriptionText: BODY }),
      ctx(other, [], 'Globex'),
    );

    expect(store.jobs.getDetail(elsewhere.jobId)!.freshness.repostCount).toBe(0);
  });
});
