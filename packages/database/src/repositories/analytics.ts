import type {
  AnalyticsOverview,
  FunnelStage,
  MetroOpportunity,
  MetroArea,
  ResumePerformance,
  RoleFamily,
  RoleFamilyPerformance,
  SalaryBandPerformance,
  SourcePerformance,
} from '@jobos/shared';
import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUS_ORDER,
  INTERVIEW_STATUSES,
  RESUME_VARIANT_LABELS,
  ROLE_FAMILY_LABELS,
  type ApplicationStatus,
  type ResumeVariant,
} from '@jobos/shared';
import { sql } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import { MatchRepository } from './matches.js';

/**
 * Conversion analytics over real local application history.
 *
 * "Reached an interview" is always computed from `application_events`, never
 * from the current status: a job that got to a technical interview and was then
 * rejected is still evidence that the strategy worked, and reading only the
 * final status would erase exactly the signal this feature exists to surface.
 */
export class AnalyticsRepository {
  private readonly matches: MatchRepository;

  constructor(private readonly db: JobOsDatabase) {
    this.matches = new MatchRepository(db);
  }

  overview(): AnalyticsOverview {
    const funnel = this.funnel();
    const roleFamilies = this.roleFamilyPerformance();
    const resumes = this.resumePerformance();
    const salaryBands = this.salaryBandPerformance();
    const remoteVsOnsite = this.remoteVsOnsitePerformance();
    const topTechnologies = this.matches.topTechnologies(70, 15);

    const totalApplications = this.countApplied();
    const totalInterviews = this.countReachedInterview();

    return {
      funnel,
      roleFamilies,
      resumes,
      salaryBands,
      remoteVsOnsite,
      topTechnologies,
      totalApplications,
      totalInterviews,
      overallInterviewRate: rate(totalInterviews, totalApplications),
    };
  }

  funnel(): FunnelStage[] {
    const rows = this.db.all<{ status: string; n: number }>(
      sql`SELECT status, COUNT(*) AS n FROM applications GROUP BY status`,
    );
    const counts = new Map(rows.map((r) => [r.status, r.n]));
    return APPLICATION_STATUS_ORDER.map((status) => ({
      status,
      label: APPLICATION_STATUS_LABELS[status],
      count: counts.get(status) ?? 0,
    }));
  }

  roleFamilyPerformance(): RoleFamilyPerformance[] {
    const rows = this.db.all<{
      roleFamily: string | null;
      applications: number;
      interviews: number;
      offers: number;
      rejections: number;
    }>(sql`
      SELECT
        m.primary_role_family AS roleFamily,
        COUNT(DISTINCT a.id) AS applications,
        COUNT(DISTINCT CASE WHEN ev.to_status IN ${INTERVIEW_STATUSES} THEN a.id END) AS interviews,
        COUNT(DISTINCT CASE WHEN ev.to_status = 'offer' THEN a.id END) AS offers,
        COUNT(DISTINCT CASE WHEN a.status = 'rejected' THEN a.id END) AS rejections
      FROM applications a
      JOIN jobs j ON j.id = a.job_id
      LEFT JOIN job_matches m ON m.job_id = j.id
      LEFT JOIN application_events ev ON ev.application_id = a.id
      WHERE a.applied_at IS NOT NULL
      GROUP BY m.primary_role_family
      HAVING applications > 0
      ORDER BY applications DESC
    `);

    return rows.map((row) => ({
      roleFamily: (row.roleFamily ?? 'other') as RoleFamily,
      label: ROLE_FAMILY_LABELS[(row.roleFamily ?? 'other') as RoleFamily] ?? 'Other',
      applications: row.applications,
      interviews: row.interviews,
      offers: row.offers,
      rejections: row.rejections,
      interviewRate: rate(row.interviews, row.applications),
    }));
  }

  resumePerformance(): ResumePerformance[] {
    const rows = this.db.all<{
      variant: string | null;
      applications: number;
      interviews: number;
    }>(sql`
      SELECT
        a.resume_variant AS variant,
        COUNT(DISTINCT a.id) AS applications,
        COUNT(DISTINCT CASE WHEN ev.to_status IN ${INTERVIEW_STATUSES} THEN a.id END) AS interviews
      FROM applications a
      LEFT JOIN application_events ev ON ev.application_id = a.id
      WHERE a.applied_at IS NOT NULL AND a.resume_variant IS NOT NULL
      GROUP BY a.resume_variant
      ORDER BY applications DESC
    `);

    return rows.map((row) => {
      const variant = (row.variant ?? 'software_engineering') as ResumeVariant;
      return {
        variant,
        label: RESUME_VARIANT_LABELS[variant] ?? variant,
        applications: row.applications,
        interviews: row.interviews,
        interviewRate: rate(row.interviews, row.applications),
      };
    });
  }

  salaryBandPerformance(): SalaryBandPerformance[] {
    const rows = this.db.all<{ band: string; applications: number; interviews: number }>(sql`
      SELECT
        CASE
          WHEN j.salary_annual_max IS NULL THEN 'Not published'
          WHEN j.salary_annual_max < 90000 THEN 'Under $90K'
          WHEN j.salary_annual_max < 120000 THEN '$90K – $120K'
          WHEN j.salary_annual_max < 150000 THEN '$120K – $150K'
          WHEN j.salary_annual_max < 200000 THEN '$150K – $200K'
          ELSE '$200K+'
        END AS band,
        COUNT(DISTINCT a.id) AS applications,
        COUNT(DISTINCT CASE WHEN ev.to_status IN ${INTERVIEW_STATUSES} THEN a.id END) AS interviews
      FROM applications a
      JOIN jobs j ON j.id = a.job_id
      LEFT JOIN application_events ev ON ev.application_id = a.id
      WHERE a.applied_at IS NOT NULL
      GROUP BY band
      ORDER BY applications DESC
    `);

    return rows.map((row) => ({
      band: row.band,
      applications: row.applications,
      interviews: row.interviews,
      interviewRate: rate(row.interviews, row.applications),
    }));
  }

  remoteVsOnsitePerformance(): {
    label: string;
    applications: number;
    interviews: number;
    interviewRate: number;
  }[] {
    const rows = this.db.all<{ label: string; applications: number; interviews: number }>(sql`
      SELECT
        CASE j.remote_type
          WHEN 'remote' THEN 'Remote'
          WHEN 'hybrid' THEN 'Hybrid'
          WHEN 'onsite' THEN 'Onsite'
          ELSE 'Unspecified'
        END AS label,
        COUNT(DISTINCT a.id) AS applications,
        COUNT(DISTINCT CASE WHEN ev.to_status IN ${INTERVIEW_STATUSES} THEN a.id END) AS interviews
      FROM applications a
      JOIN jobs j ON j.id = a.job_id
      LEFT JOIN application_events ev ON ev.application_id = a.id
      WHERE a.applied_at IS NOT NULL
      GROUP BY label
      ORDER BY applications DESC
    `);

    return rows.map((row) => ({
      label: row.label,
      applications: row.applications,
      interviews: row.interviews,
      interviewRate: rate(row.interviews, row.applications),
    }));
  }

  /**
   * Where the market is, per configured metro. Answers the relocation question
   * with counts from the local job store rather than intuition.
   */
  metroOpportunities(metros: MetroArea[], minScore = 70): MetroOpportunity[] {
    const rows = this.db.all<{
      metroId: string;
      matchingRoles: number;
      averageScore: number | null;
      degreeRequired: number;
      clearanceRequired: number;
      remoteAvailable: number;
    }>(sql`
      SELECT
        metro.value AS metroId,
        COUNT(DISTINCT j.id) AS matchingRoles,
        AVG(m.score) AS averageScore,
        SUM(CASE WHEN m.degree_requirement IN ('required', 'advanced_required') THEN 1 ELSE 0 END) AS degreeRequired,
        SUM(CASE WHEN m.clearance != 'none' THEN 1 ELSE 0 END) AS clearanceRequired,
        SUM(CASE WHEN j.remote_type = 'remote' THEN 1 ELSE 0 END) AS remoteAvailable
      FROM jobs j
      JOIN json_each(j.metro_ids) AS metro
      LEFT JOIN job_matches m ON m.job_id = j.id
      WHERE j.is_active = 1 AND COALESCE(m.score, 0) >= ${minScore}
      GROUP BY metro.value
      ORDER BY matchingRoles DESC
    `);

    const nameById = new Map(metros.map((m) => [m.id, m.name]));

    return rows.map((row) => ({
      metroId: row.metroId,
      metroName: nameById.get(row.metroId) ?? row.metroId,
      matchingRoles: row.matchingRoles,
      averageScore: Math.round((row.averageScore ?? 0) * 10) / 10,
      medianSalary: this.medianSalaryForMetro(row.metroId, minScore),
      degreeRequiredPct: row.matchingRoles === 0 ? 0 : row.degreeRequired / row.matchingRoles,
      clearanceRequiredPct: row.matchingRoles === 0 ? 0 : row.clearanceRequired / row.matchingRoles,
      remoteAvailable: row.remoteAvailable,
    }));
  }

  /**
   * True median of published salaries in a metro.
   *
   * Deliberately not AVG: a handful of very senior postings drags the mean well
   * above what the metro actually pays, which would misinform a relocation
   * decision. Jobs without a published salary are excluded rather than treated
   * as zero.
   */
  private medianSalaryForMetro(metroId: string, minScore: number): number | null {
    const row = this.db.get<{ median: number | null }>(sql`
      WITH ranked AS (
        SELECT j.salary_annual_max AS salary,
               ROW_NUMBER() OVER (ORDER BY j.salary_annual_max) AS rn,
               COUNT(*) OVER () AS total
        FROM jobs j
        JOIN json_each(j.metro_ids) AS metro
        LEFT JOIN job_matches m ON m.job_id = j.id
        WHERE metro.value = ${metroId}
          AND j.is_active = 1
          AND j.salary_annual_max IS NOT NULL
          AND COALESCE(m.score, 0) >= ${minScore}
      )
      SELECT AVG(salary) AS median FROM ranked
      WHERE rn IN ((total + 1) / 2, (total + 2) / 2)
    `);
    return row?.median === null || row?.median === undefined ? null : Math.round(row.median);
  }

  countApplied(): number {
    const row = this.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM applications WHERE applied_at IS NOT NULL`,
    );
    return row?.n ?? 0;
  }

  countReachedInterview(): number {
    const row = this.db.get<{ n: number }>(sql`
      SELECT COUNT(DISTINCT application_id) AS n
      FROM application_events
      WHERE to_status IN ${INTERVIEW_STATUSES}
    `);
    return row?.n ?? 0;
  }

  countActiveInterviews(): number {
    const row = this.db.get<{ n: number }>(sql`
      SELECT COUNT(*) AS n FROM applications WHERE status IN ${INTERVIEW_STATUSES}
    `);
    return row?.n ?? 0;
  }

  countByStatus(status: ApplicationStatus): number {
    const row = this.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM applications WHERE status = ${status}`,
    );
    return row?.n ?? 0;
  }
}

function rate(numerator: number, denominator: number): number {
  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * 10000) / 10000;
}

/**
 * Per-source analytics.
 *
 * Kept separate from the candidate-facing analytics because it answers a
 * different question: not "which of my applications work" but "which of these
 * boards is worth the request budget".
 */
export class SourceAnalyticsRepository {
  constructor(private readonly db: JobOsDatabase) {}

  performance(): SourcePerformance[] {
    const rows = this.db.all<{
      sourceId: number;
      name: string;
      provider: string;
      sourceKind: string;
      enabled: number;
      priority: number;
      lastSuccessAt: string | null;
      lastError: string | null;
      fetched: number;
      canonical: number;
      unique_jobs: number;
      highFit: number;
      applications: number;
      interviews: number;
      offers: number;
      discovered: number;
    }>(sql`
      SELECT
        sc.id AS sourceId,
        sc.name AS name,
        sc.provider AS provider,
        sc.source_kind AS sourceKind,
        sc.enabled AS enabled,
        sc.priority AS priority,
        sc.last_success_at AS lastSuccessAt,
        sc.last_error AS lastError,
        COUNT(DISTINCT o.job_id) AS fetched,
        COUNT(DISTINCT CASE WHEN o.is_canonical = 1 THEN o.job_id END) AS canonical,
        -- A job only this source reported.
        COUNT(DISTINCT CASE
          WHEN (SELECT COUNT(*) FROM job_source_occurrences x WHERE x.job_id = o.job_id) = 1
          THEN o.job_id END) AS unique_jobs,
        COUNT(DISTINCT CASE WHEN m.score >= 80 THEN o.job_id END) AS highFit,
        COUNT(DISTINCT CASE WHEN a.applied_at IS NOT NULL THEN a.id END) AS applications,
        COUNT(DISTINCT CASE WHEN ev.to_status IN ${INTERVIEW_STATUSES} THEN a.id END) AS interviews,
        COUNT(DISTINCT CASE WHEN ev.to_status = 'offer' THEN a.id END) AS offers,
        (SELECT COUNT(*) FROM jobs dj WHERE dj.discovered_via_source_id = sc.id) AS discovered
      FROM source_configs sc
      LEFT JOIN job_source_occurrences o ON o.source_config_id = sc.id
      LEFT JOIN jobs j ON j.id = o.job_id
      LEFT JOIN job_matches m ON m.job_id = o.job_id
      LEFT JOIN applications a ON a.job_id = o.job_id
      LEFT JOIN application_events ev ON ev.application_id = a.id
      GROUP BY sc.id
      ORDER BY fetched DESC, sc.name ASC
    `);

    return rows.map((row) => {
      const duplicates = Math.max(0, row.fetched - row.unique_jobs);
      return {
        sourceId: row.sourceId,
        name: row.name,
        provider: row.provider as SourcePerformance['provider'],
        sourceKind: row.sourceKind as SourcePerformance['sourceKind'],
        enabled: row.enabled === 1,
        priority: row.priority,
        fetched: row.fetched,
        unique: row.unique_jobs,
        duplicates,
        duplicateRate: row.fetched === 0 ? 0 : Math.round((duplicates / row.fetched) * 1000) / 1000,
        canonical: row.canonical,
        // Jobs it found first but no longer owns — the aggregator-to-ATS handoff.
        promotedAway: Math.max(0, row.discovered - row.canonical),
        highFit: row.highFit,
        applications: row.applications,
        interviews: row.interviews,
        offers: row.offers,
        medianAgeDays: this.medianAgeDays(row.sourceId),
        lastSuccessAt: row.lastSuccessAt,
        lastError: row.lastError,
      };
    });
  }

  /**
   * Median age of the active postings a source carries — its freshness. A mean
   * would be dragged around by a handful of very old listings, which is exactly
   * the case that matters when judging a stale board.
   */
  private medianAgeDays(sourceId: number): number | null {
    const row = this.db.get<{ median: number | null }>(sql`
      WITH ranked AS (
        SELECT julianday('now') - julianday(j.posted_at) AS age,
               ROW_NUMBER() OVER (ORDER BY julianday(j.posted_at)) AS rn,
               COUNT(*) OVER () AS total
        FROM job_source_occurrences o
        JOIN jobs j ON j.id = o.job_id
        WHERE o.source_config_id = ${sourceId} AND j.posted_at IS NOT NULL AND j.is_active = 1
      )
      SELECT AVG(age) AS median FROM ranked WHERE rn IN ((total + 1) / 2, (total + 2) / 2)
    `);
    return row?.median === null || row?.median === undefined
      ? null
      : Math.round(row.median * 10) / 10;
  }
}
