import type {
  ApplicationStatus,
  JobSourceRef,
  SourceProvider,
  JobDetail,
  JobFacets,
  JobListItem,
  JobQuery,
  JobQueryResult,
  MatchTier,
  NormalizedJob,
  ParsedLocation,
  RemoteType,
  FreshnessConfidence,
  ResumeVariant,
  RoleFamily,
  SalaryPeriod,
  TierCounts,
} from '@jobos/shared';
import {
  APPLICATION_STATUS_LABELS,
  MATCH_TIER_LABELS,
  ROLE_FAMILY_LABELS,
  assessFreshness,
  descriptionSimilarity,
  formatSalaryRange,
  normalizeTitle,
  SOURCE_PRIORITY,
} from '@jobos/shared';
// Dedupe hashing is Node-only; see the note in @jobos/shared's browser barrel.
import { contentHash, dedupeKey, findDuplicate } from '@jobos/shared/node';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import {
  applications,
  employers,
  jobFeedback,
  jobMatches,
  jobSourceOccurrences,
  jobs,
} from '../schema.js';
import { nowIso, parseJson, parseStringArray, stringifyJson } from '../json.js';

/**
 * How alike two descriptions must be to count as the same role reposted.
 *
 * Deliberately high. A false positive tells the user a genuinely new opening is
 * a ghost listing, which could cost them a job; a false negative only means one
 * repost goes unflagged.
 */
const REPOST_SIMILARITY = 0.72;

/** Bound on the per-employer scan, so an insert cannot become quadratic. */
const MAX_REPOST_CANDIDATES = 60;

export interface UpsertResult {
  jobId: number;
  outcome: 'added' | 'updated' | 'duplicate' | 'promoted';
  /** True when a higher-priority source took over the canonical record. */
  promoted: boolean;
}

export interface UpsertContext {
  /** The employer this job belongs to, resolved by the scanner. */
  employerId: number;
  /** The configured source that reported it. */
  sourceConfigId: number;
  /** Provenance quality of that source. */
  sourcePriority: number;
  /** Metro ids the job's locations resolved to, precomputed by the scanner. */
  metroIds: string[];
  seenAt?: string;
}

export class JobRepository {
  constructor(private readonly db: JobOsDatabase) {}

  /**
   * Insert or update a job, collapsing duplicates onto one canonical record.
   *
   * The same role is routinely published on several boards and with different
   * ids over time. Rather than showing it repeatedly, extra sources are
   * recorded against the canonical job so the provenance is still visible in
   * the detail view.
   */
  /**
   * Insert or update a job, collapsing every source that reports it onto one
   * canonical record.
   *
   * Provenance is the point. The same role appears on an aggregate board and
   * on the employer's own ATS; the user should see one job, applying through
   * the employer, while still being able to tell where it was first spotted.
   * Which source "wins" is decided by priority, never by recency — an
   * aggregator crawling a job today does not make its copy better than the
   * employer's own posting from last week.
   */
  upsert(job: NormalizedJob, context: UpsertContext): UpsertResult {
    const seenAt = context.seenAt ?? nowIso();
    const key = dedupeKey(job);
    const hash = contentHash(job);
    const priority = job.priority ?? context.sourcePriority ?? SOURCE_PRIORITY.AGGREGATE_BOARD;

    // Only rows that could plausibly collide are loaded — a full table scan
    // here would make a large scan quadratic.
    const candidates = this.db
      .select({
        id: jobs.id,
        dedupeKey: jobs.dedupeKey,
        contentHash: jobs.contentHash,
        applyUrl: jobs.applyUrl,
        provider: jobs.provider,
        externalId: jobs.externalId,
      })
      .from(jobs)
      .where(
        sql`${jobs.dedupeKey} = ${key}
            OR ${jobs.contentHash} = ${hash}
            OR (${jobs.provider} = ${job.provider} AND ${jobs.externalId} = ${job.externalId})`,
      )
      .all();

    const duplicate = findDuplicate(
      {
        dedupeKey: key,
        contentHash: hash,
        applyUrl: job.applyUrl,
        provider: job.provider,
        externalId: job.externalId,
      },
      candidates,
    );

    const canonicalValues = {
      provider: job.provider,
      externalId: job.externalId,
      employerId: context.employerId,
      employerName: job.employerName,
      employerDomain: job.employerDomain ?? null,
      title: job.title,
      normalizedTitle: normalizeTitle(job.title),
      descriptionHtml: job.descriptionHtml,
      descriptionText: job.descriptionText,
      locationRaw: job.locationRaw,
      locations: stringifyJson(job.locations),
      metroIds: stringifyJson(context.metroIds),
      remoteType: job.remoteType,
      employmentType: job.employmentType,
      department: job.department,
      team: job.team,
      salaryMin: job.salary?.min ?? null,
      salaryMax: job.salary?.max ?? null,
      salaryCurrency: job.salary?.currency ?? null,
      salaryPeriod: job.salary?.period ?? null,
      salaryAnnualMin: job.salary?.annualMin ?? null,
      salaryAnnualMax: job.salary?.annualMax ?? null,
      salaryRaw: job.salary?.raw ?? null,
      salarySource: job.salary?.source ?? null,
      postedAt: job.postedAt,
      applyUrl: job.applyUrl,
      sourceUrl: job.sourceUrl,
      contentHash: hash,
      dedupeKey: key,
      rawPayload: stringifyJson(job.raw),
      opportunityClass: job.opportunityClass ?? 'employment',
      tags: stringifyJson(job.tags ?? []),
      canonicalSourceId: context.sourceConfigId,
      canonicalPriority: priority,
      lastSeenAt: seenAt,
      isActive: true,
      closedAt: null,
    };

    if (!duplicate) {
      // Before storing a new posting, look for earlier ones of the same role by
      // the same employer. A role reposted every few weeks is a standing
      // listing, and the employer's "posted 2 days ago" says nothing about
      // that — but JobOS's own observation history does.
      const history = this.findPriorPostings(
        context.employerId,
        normalizeTitle(job.title),
        job.descriptionText,
      );

      const inserted = this.db
        .insert(jobs)
        .values({
          ...canonicalValues,
          firstSeenAt: seenAt,
          discoveredViaSourceId: context.sourceConfigId,
          // Counts relists of *this* row, so a new one starts at zero. Earlier
          // postings that live as separate rows are found again on read, and
          // adding them here too would count each of them twice.
          repostCount: 0,
          // The date, though, is pinned now: it is what lets a list row show how
          // long the role has been on the market without re-running similarity.
          originalFirstSeenAt: history[0]?.firstSeenAt ?? seenAt,
        })
        .returning({ id: jobs.id })
        .get();
      this.recordOccurrence(inserted.id, job, context, priority, true, seenAt);
      return { jobId: inserted.id, outcome: 'added', promoted: false };
    }

    const existing = this.db
      .select({
        canonicalPriority: jobs.canonicalPriority,
        provider: jobs.provider,
        externalId: jobs.externalId,
        isActive: jobs.isActive,
        firstSeenAt: jobs.firstSeenAt,
        repostCount: jobs.repostCount,
        originalFirstSeenAt: jobs.originalFirstSeenAt,
      })
      .from(jobs)
      .where(eq(jobs.id, duplicate.id))
      .get();

    /*
     * A repost usually lands here rather than as a new row: the same role at
     * the same employer and location produces the same dedupe key, so the
     * second posting updates the first. Left alone the update would clear
     * `closed_at` and the reappearance would vanish — the record would show one
     * posting open since April rather than a role that has been filled and
     * relisted.
     *
     * So the count is incremented at the moment of reactivation, and the
     * original sighting date is pinned before `canonicalValues` overwrites it.
     */
    const reactivated = existing?.isActive === false;
    const repostFields = reactivated
      ? {
          repostCount: (existing?.repostCount ?? 0) + 1,
          originalFirstSeenAt: existing?.originalFirstSeenAt ?? existing?.firstSeenAt ?? seenAt,
        }
      : {
          repostCount: existing?.repostCount ?? 0,
          originalFirstSeenAt: existing?.originalFirstSeenAt ?? existing?.firstSeenAt ?? seenAt,
        };

    const isSameSource =
      duplicate.provider === job.provider && duplicate.externalId === job.externalId;
    const existingPriority = existing?.canonicalPriority ?? SOURCE_PRIORITY.AGGREGATE_BOARD;

    // A discovery record points at a posting rather than being one, so it never
    // supplies canonical data even when it is the only thing we have.
    const canBeCanonical = job.isDiscoveryOnly !== true;
    const outranksExisting = canBeCanonical && priority > existingPriority;

    if (isSameSource) {
      // Refreshing the record that already owns this job.
      this.db
        .update(jobs)
        .set({ ...canonicalValues, ...repostFields })
        .where(eq(jobs.id, duplicate.id))
        .run();
      this.recordOccurrence(duplicate.id, job, context, priority, true, seenAt);
      return { jobId: duplicate.id, outcome: 'updated', promoted: false };
    }

    if (outranksExisting) {
      // A better source has been found: it takes over the canonical fields —
      // description, salary, and crucially the employer's own application URL.
      this.db
        .update(jobs)
        .set({ ...canonicalValues, ...repostFields })
        .where(eq(jobs.id, duplicate.id))
        .run();
      this.db
        .update(jobSourceOccurrences)
        .set({ isCanonical: false })
        .where(eq(jobSourceOccurrences.jobId, duplicate.id))
        .run();
      this.recordOccurrence(duplicate.id, job, context, priority, true, seenAt);
      return { jobId: duplicate.id, outcome: 'promoted', promoted: true };
    }

    // A lower-or-equal-priority source: recorded for provenance, but it does
    // not touch the canonical data. `last_seen_at` still advances so the job is
    // not closed while an aggregator still lists it.
    this.db
      .update(jobs)
      .set({ lastSeenAt: seenAt, isActive: true, closedAt: null, ...repostFields })
      .where(eq(jobs.id, duplicate.id))
      .run();
    this.recordOccurrence(duplicate.id, job, context, priority, false, seenAt);
    return { jobId: duplicate.id, outcome: 'duplicate', promoted: false };
  }

  /** Record (or refresh) one source's sighting of a job. */
  /**
   * Earlier postings of the same role by the same employer, oldest first.
   *
   * Narrowed to a matching normalised title before any text comparison is done:
   * similarity is the expensive part, and an employer with hundreds of open
   * roles would otherwise make every insert quadratic. Closed postings are
   * included deliberately — a role that was filled and reposted is exactly the
   * pattern worth surfacing.
   */
  private findPriorPostings(
    employerId: number,
    normalizedTitle: string,
    descriptionText: string,
  ): {
    jobId: number;
    firstSeenAt: string;
    lastSeenAt: string;
    closedAt: string | null;
    similarity: number;
  }[] {
    if (!descriptionText.trim()) return [];

    const candidates = this.db.all<{
      id: number;
      description_text: string;
      first_seen_at: string;
      last_seen_at: string;
      closed_at: string | null;
    }>(sql`
      SELECT id, description_text, first_seen_at, last_seen_at, closed_at
      FROM jobs
      WHERE employer_id = ${employerId}
        AND normalized_title = ${normalizedTitle}
      ORDER BY first_seen_at ASC
      LIMIT ${MAX_REPOST_CANDIDATES}
    `);

    return candidates
      .map((row) => ({
        jobId: row.id,
        firstSeenAt: row.first_seen_at,
        lastSeenAt: row.last_seen_at,
        closedAt: row.closed_at,
        similarity: descriptionSimilarity(descriptionText, row.description_text ?? ''),
      }))
      .filter((row) => row.similarity >= REPOST_SIMILARITY)
      .sort((a, b) => a.firstSeenAt.localeCompare(b.firstSeenAt));
  }

  private recordOccurrence(
    jobId: number,
    job: NormalizedJob,
    context: UpsertContext,
    priority: number,
    isCanonical: boolean,
    seenAt: string,
  ): void {
    this.db
      .insert(jobSourceOccurrences)
      .values({
        jobId,
        provider: job.provider,
        externalId: job.externalId,
        sourceConfigId: context.sourceConfigId,
        employerNameAtSource: job.employerName,
        sourceUrl: job.sourceUrl,
        applyUrl: job.applyUrl,
        priority,
        isCanonical,
        titleAtSource: job.title,
        firstSeenAt: seenAt,
        lastSeenAt: seenAt,
      })
      .onConflictDoUpdate({
        target: [jobSourceOccurrences.provider, jobSourceOccurrences.externalId],
        // firstSeenAt is deliberately absent: it records when this source first
        // reported the job, which never changes.
        set: { lastSeenAt: seenAt, isCanonical, priority, jobId },
      })
      .run();
  }

  /**
   * Mark postings that were not seen in this scan as closed.
   *
   * Only companies that were actually scanned are considered: a source that
   * errored must not silently close every job it previously supplied.
   */
  closeMissing(sourceConfigIds: number[], scanStartedAt: string): number {
    if (sourceConfigIds.length === 0) return 0;
    const result = this.db
      .update(jobs)
      .set({ isActive: false, closedAt: nowIso() })
      .where(
        and(
          inArray(jobs.canonicalSourceId, sourceConfigIds),
          eq(jobs.isActive, true),
          sql`${jobs.lastSeenAt} < ${scanStartedAt}`,
        ),
      )
      .run();
    return result.changes;
  }

  query(request: JobQuery): JobQueryResult {
    const where = buildWhere(request.filter);
    const orderBy = buildOrderBy(request.sort);

    const rows = this.db.all<JobListRow>(sql`
      SELECT
        j.id, j.title, j.employer_id AS employerId, j.employer_name AS employerName,
        j.provider, j.locations, j.remote_type AS remoteType,
        j.opportunity_class AS opportunityClass,
        j.salary_min AS salaryMin, j.salary_max AS salaryMax, j.salary_period AS salaryPeriod,
        j.salary_annual_max AS salaryAnnualMax,
        j.posted_at AS postedAt, j.first_seen_at AS firstSeenAt, j.apply_url AS applyUrl,
        j.is_hidden AS isHidden,
        cs.name AS canonicalSourceName,
        dv.name AS discoveredViaName,
        (SELECT COUNT(*) FROM job_source_occurrences o WHERE o.job_id = j.id) AS sourceCount,
        j.repost_count AS repostCount,
        j.original_first_seen_at AS originalFirstSeenAt,
        m.score, m.tier, m.primary_role_family AS primaryRoleFamily,
        m.degree_requirement AS degreeRequirement, m.clearance, m.risk_count AS riskCount,
        COALESCE(a.status, 'discovered') AS status,
        f.sentiment
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      LEFT JOIN job_feedback f ON f.job_id = j.id
      LEFT JOIN source_configs cs ON cs.id = j.canonical_source_id
      LEFT JOIN source_configs dv ON dv.id = j.discovered_via_source_id
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ${request.limit} OFFSET ${request.offset}
    `);

    const totalRow = this.db.get<{ n: number }>(sql`
      SELECT COUNT(*) AS n
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      LEFT JOIN job_feedback f ON f.job_id = j.id
      WHERE ${where}
    `);

    return {
      items: rows.map(toListItem),
      total: totalRow?.n ?? 0,
      counts: this.tierCounts(request.filter),
    };
  }

  /**
   * The daily queue: the best jobs the user has not been shown yet.
   *
   * Ranked by fit rather than recency, and drawn from everything not yet
   * digested rather than only from today's arrivals. A strong match found on a
   * quiet Tuesday should not fall off the list because Wednesday brought more
   * volume — the point of a daily digest is that nothing good is missed, not
   * that it mirrors the scan schedule.
   */
  digest(limit: number, filter: JobQuery['filter'] = {}): JobListItem[] {
    const where = buildWhere({ ...filter, includeHidden: false });
    const rows = this.db.all<JobListRow>(sql`
      SELECT
        j.id, j.title, j.employer_id AS employerId, j.employer_name AS employerName,
        j.provider, j.locations, j.remote_type AS remoteType,
        j.opportunity_class AS opportunityClass,
        j.salary_min AS salaryMin, j.salary_max AS salaryMax, j.salary_period AS salaryPeriod,
        j.salary_annual_max AS salaryAnnualMax,
        j.posted_at AS postedAt, j.first_seen_at AS firstSeenAt, j.apply_url AS applyUrl,
        j.is_hidden AS isHidden,
        cs.name AS canonicalSourceName,
        dv.name AS discoveredViaName,
        (SELECT COUNT(*) FROM job_source_occurrences o WHERE o.job_id = j.id) AS sourceCount,
        m.score, m.tier, m.primary_role_family AS primaryRoleFamily,
        m.degree_requirement AS degreeRequirement, m.clearance, m.risk_count AS riskCount,
        COALESCE(a.status, 'discovered') AS status,
        f.sentiment
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      LEFT JOIN job_feedback f ON f.job_id = j.id
      LEFT JOIN source_configs cs ON cs.id = j.canonical_source_id
      LEFT JOIN source_configs dv ON dv.id = j.discovered_via_source_id
      WHERE ${where}
        AND j.digested_at IS NULL
        AND a.status IS NULL
        AND (f.sentiment IS NULL OR f.sentiment <> 'dislike')
        AND m.score IS NOT NULL
      ORDER BY m.score DESC, j.first_seen_at DESC
      LIMIT ${limit}
    `);
    return rows.map(toListItem);
  }

  /** Record that these jobs have been shown, so tomorrow brings different ones. */
  markDigested(jobIds: number[], at = nowIso()): number {
    if (jobIds.length === 0) return 0;
    const result = this.db
      .update(jobs)
      .set({ digestedAt: at })
      .where(inArray(jobs.id, jobIds))
      .run();
    return result.changes;
  }

  /** How many scored, unseen jobs are waiting. Drives the sidebar badge. */
  pendingDigestCount(filter: JobQuery['filter'] = {}): number {
    const where = buildWhere({ ...filter, includeHidden: false });
    const row = this.db.get<{ n: number }>(sql`
      SELECT COUNT(*) AS n
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      LEFT JOIN job_feedback f ON f.job_id = j.id
      WHERE ${where}
        AND j.digested_at IS NULL
        AND a.status IS NULL
        AND (f.sentiment IS NULL OR f.sentiment <> 'dislike')
        AND m.score IS NOT NULL
    `);
    return row?.n ?? 0;
  }

  tierCounts(filter: JobQuery['filter']): TierCounts {
    // Tier counts describe the queue as a whole, so the tier filter itself is
    // dropped — otherwise selecting "Excellent" would zero the other counts
    // and the tier chips would stop being navigable.
    const where = buildWhere({
      ...filter,
      tiers: undefined,
      minScore: undefined,
      maxScore: undefined,
    });
    const rows = this.db.all<{ tier: string | null; n: number }>(sql`
      SELECT m.tier AS tier, COUNT(*) AS n
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      LEFT JOIN job_feedback f ON f.job_id = j.id
      WHERE ${where}
      GROUP BY m.tier
    `);

    const counts: TierCounts = { excellent: 0, strong: 0, possible: 0, deprioritized: 0, total: 0 };
    for (const row of rows) {
      counts.total += row.n;
      if (row.tier && row.tier in counts) {
        counts[row.tier as keyof Omit<TierCounts, 'total'>] += row.n;
      } else {
        // Unscored jobs sit with the deprioritized group so the tiers add up.
        counts.deprioritized += row.n;
      }
    }
    return counts;
  }

  facets(filter: JobQuery['filter']): JobFacets {
    const where = buildWhere(filter);
    const base = sql`
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      LEFT JOIN job_feedback f ON f.job_id = j.id
      WHERE ${where}
    `;

    const tierRows = this.db.all<{ value: string | null; n: number }>(
      sql`SELECT m.tier AS value, COUNT(*) AS n ${base} GROUP BY m.tier`,
    );
    const remoteRows = this.db.all<{ value: string; n: number }>(
      sql`SELECT j.remote_type AS value, COUNT(*) AS n ${base} GROUP BY j.remote_type`,
    );
    const familyRows = this.db.all<{ value: string | null; n: number }>(
      sql`SELECT m.primary_role_family AS value, COUNT(*) AS n ${base} GROUP BY m.primary_role_family ORDER BY n DESC LIMIT 30`,
    );
    const companyRows = this.db.all<{ value: number; label: string; n: number }>(
      sql`SELECT j.employer_id AS value, j.employer_name AS label, COUNT(*) AS n ${base} GROUP BY j.employer_id ORDER BY n DESC LIMIT 50`,
    );
    const statusRows = this.db.all<{ value: string; n: number }>(
      sql`SELECT COALESCE(a.status, 'discovered') AS value, COUNT(*) AS n ${base} GROUP BY COALESCE(a.status, 'discovered')`,
    );
    // Metro ids are a JSON array per row, so they are counted with json_each
    // rather than a GROUP BY on the column.
    const metroRows = this.db.all<{ value: string; n: number }>(sql`
      SELECT metro.value AS value, COUNT(*) AS n
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      LEFT JOIN job_feedback f ON f.job_id = j.id
      JOIN json_each(j.metro_ids) AS metro
      WHERE ${where}
      GROUP BY metro.value
      ORDER BY n DESC
      LIMIT 50
    `);

    return {
      tiers: tierRows.map((r) => ({
        value: r.value ?? 'unscored',
        label: r.value ? (MATCH_TIER_LABELS[r.value as MatchTier] ?? r.value) : 'Unscored',
        count: r.n,
      })),
      remoteTypes: remoteRows.map((r) => ({
        value: r.value,
        label: remoteLabel(r.value as RemoteType),
        count: r.n,
      })),
      roleFamilies: familyRows
        .filter((r) => r.value !== null)
        .map((r) => ({
          value: r.value!,
          label: ROLE_FAMILY_LABELS[r.value as RoleFamily] ?? r.value!,
          count: r.n,
        })),
      metros: metroRows.map((r) => ({ value: r.value, label: r.value, count: r.n })),
      companies: companyRows.map((r) => ({ value: String(r.value), label: r.label, count: r.n })),
      statuses: statusRows.map((r) => ({
        value: r.value,
        label: APPLICATION_STATUS_LABELS[r.value as ApplicationStatus] ?? r.value,
        count: r.n,
      })),
    };
  }

  getDetail(id: number): JobDetail | null {
    const row = this.db
      .select()
      .from(jobs)
      .leftJoin(employers, eq(employers.id, jobs.employerId))
      .where(eq(jobs.id, id))
      .get();
    if (!row) return null;

    const job = row.jobs;
    const match = this.db.select().from(jobMatches).where(eq(jobMatches.jobId, id)).get();
    const application = this.db.select().from(applications).where(eq(applications.jobId, id)).get();
    const feedback = this.db.select().from(jobFeedback).where(eq(jobFeedback.jobId, id)).get();
    const occurrenceRows = this.db.all<OccurrenceRow>(sql`
      SELECT o.*, sc.name AS sourceName, sc.source_kind AS sourceKind,
             sc.attribution_text AS attributionText, sc.attribution_url AS attributionUrl
      FROM job_source_occurrences o
      LEFT JOIN source_configs sc ON sc.id = o.source_config_id
      WHERE o.job_id = ${id}
      ORDER BY o.is_canonical DESC, o.priority DESC, o.first_seen_at ASC
    `);

    const occurrences: JobSourceRef[] = occurrenceRows.map((row) => ({
      id: row.id,
      sourceConfigId: row.source_config_id,
      provider: row.provider as SourceProvider,
      sourceName: row.sourceName,
      sourceKind: row.sourceKind as JobSourceRef['sourceKind'],
      sourceUrl: row.source_url,
      applyUrl: row.apply_url,
      priority: row.priority,
      isCanonical: row.is_canonical === 1,
      firstSeenAt: row.first_seen_at,
      lastSeenAt: row.last_seen_at,
      attribution:
        row.attributionText && row.attributionUrl
          ? { text: row.attributionText, url: row.attributionUrl }
          : null,
    }));

    // Recomputed on read rather than cached: `repost_count` is a snapshot from
    // the moment the row was inserted, and more postings may have appeared
    // since. The query is bounded to one employer and title, so it is cheap.
    const priors = this.findPriorPostings(
      job.employerId,
      job.normalizedTitle,
      job.descriptionText ?? '',
    ).filter((p) => p.jobId !== id);

    const freshness = assessFreshness({
      firstSeenAt: job.originalFirstSeenAt ?? job.firstSeenAt,
      lastSeenAt: job.lastSeenAt,
      postedAt: job.postedAt,
      isActive: job.isActive,
      // Relists update this same row, so the count they left behind is the only
      // record of them — `closed_at` is cleared the moment the job reappears.
      relistCount: job.repostCount ?? 0,
      priors,
    });

    const discoveredViaRow = job.discoveredViaSourceId
      ? this.db.get<{ id: number; name: string; provider: string }>(sql`
          SELECT id, name, provider FROM source_configs WHERE id = ${job.discoveredViaSourceId}
        `)
      : undefined;

    const locations = parseJson<ParsedLocation[]>(job.locations, []);

    return {
      id: job.id,
      provider: job.provider as SourceProvider,
      externalId: job.externalId,
      employerId: job.employerId,
      employerName: job.employerName,
      employerDomain: job.employerDomain,
      employerCareerUrl: row.employers?.careerPageUrl ?? null,
      companyIndustry: row.employers?.industry ?? null,
      opportunityClass: job.opportunityClass as JobDetail['opportunityClass'],
      tags: parseStringArray(job.tags),
      canonicalSource: occurrences.find((o) => o.isCanonical) ?? null,
      discoveredVia: discoveredViaRow
        ? {
            id: discoveredViaRow.id,
            name: discoveredViaRow.name,
            provider: discoveredViaRow.provider as SourceProvider,
          }
        : null,
      occurrences,
      title: job.title,
      descriptionHtml: job.descriptionHtml,
      descriptionText: job.descriptionText,
      locationRaw: job.locationRaw,
      locations,
      locationLabel: describeLocations(locations),
      remoteType: job.remoteType as RemoteType,
      employmentType: job.employmentType,
      department: job.department,
      team: job.team,
      salaryLabel: formatSalaryRange(
        job.salaryMin,
        job.salaryMax,
        job.salaryPeriod as SalaryPeriod | null,
      ),
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      salaryPeriod: job.salaryPeriod as SalaryPeriod | null,
      salaryAnnualMin: job.salaryAnnualMin,
      salaryAnnualMax: job.salaryAnnualMax,
      postedAt: job.postedAt,
      firstSeenAt: job.firstSeenAt,
      lastSeenAt: job.lastSeenAt,
      applyUrl: job.applyUrl,
      sourceUrl: job.sourceUrl,
      isActive: job.isActive,
      freshness,
      match: match
        ? {
            score: match.score,
            baseScore: match.baseScore,
            tier: match.tier as MatchTier,
            dimensions: parseJson(match.dimensions, []),
            penalties: parseJson(match.penalties, []),
            explanation: parseJson(match.explanation, { strengths: [], partials: [], risks: [] }),
            matchedSkills: parseStringArray(match.matchedSkills),
            missingSkills: parseStringArray(match.missingSkills),
            recommendedResumeVariant: match.recommendedResumeVariant as ResumeVariant,
            analysis: parseJson(match.analysis, {} as NonNullable<JobDetail['match']>['analysis']),
            scoredAt: match.scoredAt,
          }
        : null,
      application: application
        ? {
            id: application.id,
            status: application.status as ApplicationStatus,
            appliedAt: application.appliedAt,
            notes: application.notes,
            resumeVariant: application.resumeVariant as ResumeVariant | null,
            outcome: application.outcome,
          }
        : null,
      feedback: feedback
        ? {
            sentiment: feedback.sentiment as 'like' | 'dislike' | null,
            skipReason: feedback.skipReason,
            scoreAdjustment: feedback.scoreAdjustment,
            notes: feedback.notes,
          }
        : null,
    };
  }

  /** Jobs needing a score, oldest first. Used after a scan and on re-score. */
  listForScoring(limit = 5000): {
    id: number;
    title: string;
    descriptionText: string;
    remoteType: RemoteType;
    locations: ParsedLocation[];
    postedAt: string | null;
    companyName: string;
    salaryMin: number | null;
    salaryMax: number | null;
    salaryPeriod: SalaryPeriod | null;
    salaryAnnualMin: number | null;
    salaryAnnualMax: number | null;
    salaryRaw: string | null;
    scoreAdjustment: number;
  }[] {
    const rows = this.db.all<ScoringRow>(sql`
      SELECT j.id, j.title, j.description_text AS descriptionText, j.remote_type AS remoteType,
             j.locations, j.posted_at AS postedAt, j.employer_name AS companyName,
             j.salary_min AS salaryMin, j.salary_max AS salaryMax, j.salary_period AS salaryPeriod,
             j.salary_annual_min AS salaryAnnualMin, j.salary_annual_max AS salaryAnnualMax,
             j.salary_raw AS salaryRaw,
             COALESCE(f.score_adjustment, 0) AS scoreAdjustment
      FROM jobs j
      LEFT JOIN job_feedback f ON f.job_id = j.id
      ORDER BY j.first_seen_at DESC
      LIMIT ${limit}
    `);
    return rows.map((r) => ({
      ...r,
      remoteType: r.remoteType as RemoteType,
      salaryPeriod: r.salaryPeriod as SalaryPeriod | null,
      locations: parseJson<ParsedLocation[]>(r.locations, []),
    }));
  }

  setHidden(id: number, hidden: boolean): void {
    this.db.update(jobs).set({ isHidden: hidden }).where(eq(jobs.id, id)).run();
  }

  count(activeOnly = false): number {
    const row = activeOnly
      ? this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM jobs WHERE is_active = 1`)
      : this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM jobs`);
    return row?.n ?? 0;
  }

  countDiscoveredSince(iso: string): number {
    const row = this.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM jobs WHERE first_seen_at >= ${iso}`,
    );
    return row?.n ?? 0;
  }

  /** All active apply URLs, used by the exporter and the duplicate audit. */
  allForExport(): Record<string, unknown>[] {
    return this.db.all<Record<string, unknown>>(sql`
      SELECT j.id, j.employer_name AS company, j.title, j.remote_type AS remote,
             j.location_raw AS location, j.salary_annual_min AS salaryMin,
             j.salary_annual_max AS salaryMax, j.posted_at AS postedAt,
             j.first_seen_at AS discoveredAt, j.apply_url AS applyUrl, j.provider,
             j.is_active AS isActive,
             m.score, m.tier, m.primary_role_family AS roleFamily,
             COALESCE(a.status, 'discovered') AS status
      FROM jobs j
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN applications a ON a.job_id = j.id
      ORDER BY j.first_seen_at DESC
    `);
  }
}

interface JobListRow {
  id: number;
  title: string;
  employerId: number;
  employerName: string;
  provider: string;
  opportunityClass: string;
  canonicalSourceName: string | null;
  discoveredViaName: string | null;
  sourceCount: number;
  repostCount: number | null;
  originalFirstSeenAt: string | null;
  locations: string;
  remoteType: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: string | null;
  salaryAnnualMax: number | null;
  postedAt: string | null;
  firstSeenAt: string;
  applyUrl: string;
  isHidden: number;
  score: number | null;
  tier: string | null;
  primaryRoleFamily: string | null;
  degreeRequirement: string | null;
  clearance: string | null;
  riskCount: number | null;
  status: string;
  sentiment: string | null;
}

interface OccurrenceRow {
  id: number;
  provider: string;
  external_id: string;
  source_config_id: number | null;
  employer_name_at_source: string;
  source_url: string;
  apply_url: string;
  priority: number;
  is_canonical: number;
  title_at_source: string | null;
  first_seen_at: string;
  last_seen_at: string;
  sourceName: string | null;
  sourceKind: string | null;
  attributionText: string | null;
  attributionUrl: string | null;
}

interface ScoringRow {
  id: number;
  title: string;
  descriptionText: string;
  remoteType: string;
  locations: string;
  postedAt: string | null;
  companyName: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryPeriod: string | null;
  salaryAnnualMin: number | null;
  salaryAnnualMax: number | null;
  salaryRaw: string | null;
  scoreAdjustment: number;
}

/**
 * Cheap freshness label for a list row.
 *
 * Uses only what the row already carries — the repost count and how long the
 * role has been on the market. The detail view recomputes the full assessment,
 * including description similarity, which is far too expensive to run for every
 * row of a query.
 */
function summariseFreshness(row: JobListRow): FreshnessConfidence {
  const reposts = row.repostCount ?? 0;
  const since = row.originalFirstSeenAt ?? row.firstSeenAt;
  const days = Math.max(0, (Date.now() - new Date(since).getTime()) / 86_400_000);

  // Calibrated against the full assessment so a row and its detail pane never
  // disagree: one relist alone scores 80 there, which is still high, and a
  // badge saying otherwise would just look like a bug.
  if (reposts >= 3 || days >= 150) return 'low';
  if (reposts >= 2 || days >= 90) return 'moderate';
  return 'high';
}

function toListItem(row: JobListRow): JobListItem {
  const locations = parseJson<ParsedLocation[]>(row.locations, []);
  return {
    id: row.id,
    title: row.title,
    employerId: row.employerId,
    employerName: row.employerName,
    provider: row.provider as SourceProvider,
    canonicalSourceName: row.canonicalSourceName,
    // Only worth showing when it differs from the canonical source.
    discoveredViaName:
      row.discoveredViaName && row.discoveredViaName !== row.canonicalSourceName
        ? row.discoveredViaName
        : null,
    sourceCount: row.sourceCount ?? 1,
    // A list row gets the summary rather than a full assessment: the detail
    // pane recomputes properly, and running that per row would make the query
    // hundreds of extra lookups.
    freshness: summariseFreshness(row),
    repostCount: row.repostCount ?? 0,
    opportunityClass: row.opportunityClass as JobListItem['opportunityClass'],
    locationLabel: describeLocations(locations),
    remoteType: row.remoteType as RemoteType,
    salaryLabel: formatSalaryRange(
      row.salaryMin,
      row.salaryMax,
      row.salaryPeriod as SalaryPeriod | null,
    ),
    salaryAnnualMax: row.salaryAnnualMax,
    postedAt: row.postedAt,
    firstSeenAt: row.firstSeenAt,
    score: row.score,
    tier: row.tier as MatchTier | null,
    primaryRoleFamily: row.primaryRoleFamily as RoleFamily | null,
    status: row.status as ApplicationStatus,
    applyUrl: row.applyUrl,
    degreeRequired:
      row.degreeRequirement === 'required' || row.degreeRequirement === 'advanced_required',
    clearanceRequired: row.clearance !== null && row.clearance !== 'none',
    riskCount: row.riskCount ?? 0,
    isHidden: row.isHidden === 1,
    sentiment: row.sentiment as 'like' | 'dislike' | null,
  };
}

/**
 * Build the label shown in the table.
 *
 * A multi-location posting leads with a US location when it has one. Otherwise
 * a role open to US-remote can display as "Asia +1" purely because of the order
 * the provider listed its offices, which reads as unavailable when it is not.
 */
function describeLocations(locations: ParsedLocation[]): string {
  if (locations.length === 0) return '—';

  const primary =
    locations.find((l) => l.stateCode !== null) ??
    locations.find((l) => l.country === 'US') ??
    locations.find((l) => l.country !== 'non-US') ??
    locations[0]!;

  const label =
    primary.city && primary.stateCode
      ? `${primary.city}, ${primary.stateCode}`
      : primary.isRemote
        ? primary.country === 'US'
          ? 'Remote (US)'
          : 'Remote'
        : (primary.city ?? primary.raw ?? '—');

  return locations.length === 1 ? label : `${label} +${locations.length - 1}`;
}

function remoteLabel(type: RemoteType): string {
  return { remote: 'Remote', hybrid: 'Hybrid', onsite: 'Onsite', unknown: 'Unspecified' }[type];
}

/**
 * Build the WHERE clause for a Discover query.
 *
 * All values are bound as parameters through drizzle's `sql` template, so user
 * text (the search box in particular) can never be interpolated into SQL.
 */
function buildWhere(filter: JobQuery['filter']): SQL {
  const clauses: SQL[] = [];

  if (!filter.includeInactive) clauses.push(sql`j.is_active = 1`);

  if (filter.hiddenOnly) clauses.push(sql`j.is_hidden = 1`);
  else if (!filter.includeHidden) clauses.push(sql`j.is_hidden = 0`);

  if (filter.minScore !== undefined) clauses.push(sql`COALESCE(m.score, 0) >= ${filter.minScore}`);
  if (filter.maxScore !== undefined) clauses.push(sql`COALESCE(m.score, 0) <= ${filter.maxScore}`);

  if (filter.tiers?.length) {
    clauses.push(sql`m.tier IN ${filter.tiers}`);
  }
  if (filter.remoteTypes?.length) {
    clauses.push(sql`j.remote_type IN ${filter.remoteTypes}`);
  }
  if (filter.roleFamilies?.length) {
    clauses.push(sql`m.primary_role_family IN ${filter.roleFamilies}`);
  }
  if (filter.employerIds?.length) {
    clauses.push(sql`j.employer_id IN ${filter.employerIds}`);
  }
  if (filter.sourceConfigIds?.length) {
    // Match a job if *any* source reported it, not only the canonical one —
    // "what did Remote OK contribute?" must include jobs it lost to an ATS.
    clauses.push(
      sql`EXISTS (SELECT 1 FROM job_source_occurrences o
                  WHERE o.job_id = j.id AND o.source_config_id IN ${filter.sourceConfigIds})`,
    );
  }
  if (filter.opportunityClasses?.length) {
    clauses.push(sql`j.opportunity_class IN ${filter.opportunityClasses}`);
  }
  if (filter.statuses?.length) {
    clauses.push(sql`COALESCE(a.status, 'discovered') IN ${filter.statuses}`);
  }
  if (filter.metroIds?.length) {
    clauses.push(
      sql`EXISTS (SELECT 1 FROM json_each(j.metro_ids) AS mm WHERE mm.value IN ${filter.metroIds})`,
    );
  }
  if (filter.minSalary !== undefined) {
    // A job with no published salary is kept: excluding it would hide most of
    // the market, which is the opposite of what a salary floor is for.
    clauses.push(sql`(j.salary_annual_max IS NULL OR j.salary_annual_max >= ${filter.minSalary})`);
  }
  if (filter.postedWithinDays !== undefined) {
    const cutoff = new Date(Date.now() - filter.postedWithinDays * 86_400_000).toISOString();
    clauses.push(sql`(j.posted_at IS NULL OR j.posted_at >= ${cutoff})`);
  }
  if (filter.discoveredWithinDays !== undefined) {
    const cutoff = new Date(Date.now() - filter.discoveredWithinDays * 86_400_000).toISOString();
    clauses.push(sql`j.first_seen_at >= ${cutoff}`);
  }
  if (filter.excludeDegreeRequired) {
    clauses.push(
      sql`COALESCE(m.degree_requirement, 'none') NOT IN ('required', 'advanced_required')`,
    );
  }
  if (filter.excludeClearanceRequired) {
    clauses.push(sql`COALESCE(m.clearance, 'none') = 'none'`);
  }
  if (filter.search?.trim()) {
    const term = `%${filter.search.trim().toLowerCase()}%`;
    clauses.push(
      sql`(LOWER(j.title) LIKE ${term} OR LOWER(j.employer_name) LIKE ${term} OR LOWER(j.description_text) LIKE ${term})`,
    );
  }

  if (clauses.length === 0) return sql`1 = 1`;
  return sql.join(clauses, sql` AND `);
}

function buildOrderBy(sort: JobQuery['sort']): SQL {
  switch (sort) {
    case 'newest':
      return sql`j.first_seen_at DESC, j.id DESC`;
    case 'salary':
      return sql`j.salary_annual_max DESC NULLS LAST, COALESCE(m.score, 0) DESC`;
    case 'lowest_risk':
      return sql`COALESCE(m.risk_count, 99) ASC, COALESCE(m.score, 0) DESC`;
    case 'company':
      return sql`j.employer_name ASC, COALESCE(m.score, 0) DESC`;
    case 'fit':
    default:
      return sql`COALESCE(m.score, 0) DESC, j.first_seen_at DESC`;
  }
}
