import type {
  ApplicationRecord,
  ApplicationStatus,
  JobFeedback,
  ResumeVariant,
} from '@jobos/shared';
import { AppError, INTERVIEW_STATUSES } from '@jobos/shared';
import { desc, eq, sql } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import { applicationEvents, applications, jobFeedback, resumes } from '../schema.js';
import { nowIso } from '../json.js';

type ApplicationRow = typeof applications.$inferSelect;

function toRecord(row: ApplicationRow): ApplicationRecord {
  return {
    id: row.id,
    jobId: row.jobId,
    status: row.status as ApplicationStatus,
    appliedAt: row.appliedAt,
    resumeId: row.resumeId,
    resumeVariant: row.resumeVariant as ResumeVariant | null,
    notes: row.notes,
    outcome: row.outcome,
    lastStatusChangeAt: row.lastStatusChangeAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface SetStatusInput {
  jobId: number;
  status: ApplicationStatus;
  note?: string;
  resumeId?: number | null;
  appliedAt?: string | null;
  outcome?: string | null;
}

export class ApplicationRepository {
  constructor(private readonly db: JobOsDatabase) {}

  get(jobId: number): ApplicationRecord | null {
    const row = this.db.select().from(applications).where(eq(applications.jobId, jobId)).get();
    return row ? toRecord(row) : null;
  }

  /**
   * Move a job through the pipeline, recording the transition.
   *
   * Every change writes an `application_events` row. Analytics reads history
   * rather than the current status, so a job that reached an interview and was
   * later rejected still counts as an interview in the conversion rate.
   */
  setStatus(input: SetStatusInput): ApplicationRecord {
    const timestamp = nowIso();
    const existing = this.get(input.jobId);

    // Stamp the applied date the first time a job reaches "applied", so the
    // weekly application count reflects when the work was actually done.
    const appliedAt =
      input.appliedAt !== undefined
        ? input.appliedAt
        : input.status === 'applied' && !existing?.appliedAt
          ? timestamp
          : (existing?.appliedAt ?? null);

    const resumeVariant =
      input.resumeId != null
        ? (this.db.select().from(resumes).where(eq(resumes.id, input.resumeId)).get()?.variant ??
          null)
        : (existing?.resumeVariant ?? null);

    const row = this.db.transaction((tx) => {
      const values = {
        jobId: input.jobId,
        status: input.status,
        appliedAt,
        resumeId: input.resumeId !== undefined ? input.resumeId : (existing?.resumeId ?? null),
        resumeVariant,
        outcome: input.outcome !== undefined ? input.outcome : (existing?.outcome ?? null),
        lastStatusChangeAt: timestamp,
        updatedAt: timestamp,
      };

      const row = tx
        .insert(applications)
        .values(values)
        .onConflictDoUpdate({ target: applications.jobId, set: values })
        .returning()
        .get();

      if (!existing || existing.status !== input.status) {
        tx.insert(applicationEvents)
          .values({
            applicationId: row.id,
            fromStatus: existing?.status ?? null,
            toStatus: input.status,
            note: input.note ?? null,
            occurredAt: timestamp,
          })
          .run();
      }

      return row;
    });

    return toRecord(row);
  }

  addNote(jobId: number, note: string): ApplicationRecord {
    const existing = this.get(jobId);
    const timestamp = nowIso();
    const stamped = `[${timestamp.slice(0, 10)}] ${note.trim()}`;
    const merged = existing?.notes ? `${existing.notes}\n${stamped}` : stamped;

    if (!existing) {
      // Adding a note to an untouched job implicitly starts tracking it.
      const created = this.setStatus({ jobId, status: 'discovered' });
      this.db
        .update(applications)
        .set({ notes: merged, updatedAt: timestamp })
        .where(eq(applications.id, created.id))
        .run();
      return this.get(jobId)!;
    }

    this.db
      .update(applications)
      .set({ notes: merged, updatedAt: timestamp })
      .where(eq(applications.jobId, jobId))
      .run();
    const updated = this.get(jobId);
    if (!updated) throw new AppError('NOT_FOUND', `Application for job ${jobId} disappeared`);
    return updated;
  }

  list(options: { statuses?: ApplicationStatus[]; limit?: number; offset?: number } = {}): {
    items: (ApplicationRecord & {
      job: {
        id: number;
        title: string;
        companyName: string;
        applyUrl: string;
        score: number | null;
        locationLabel: string;
      };
    })[];
    total: number;
  } {
    const limit = options.limit ?? 100;
    const offset = options.offset ?? 0;
    const statusFilter = options.statuses?.length
      ? sql`AND a.status IN ${options.statuses}`
      : sql``;

    const rows = this.db.all<ApplicationJoinRow>(sql`
      SELECT a.*, j.title AS jobTitle, e.display_name AS jobCompany,
             j.apply_url AS jobApplyUrl, j.location_raw AS jobLocation,
             m.score AS jobScore
      FROM applications a
      JOIN jobs j ON j.id = a.job_id
      JOIN employers e ON e.id = j.employer_id
      LEFT JOIN job_matches m ON m.job_id = j.id
      WHERE 1 = 1 ${statusFilter}
      ORDER BY a.last_status_change_at DESC
      LIMIT ${limit} OFFSET ${offset}
    `);

    const totalRow = this.db.get<{ n: number }>(sql`
      SELECT COUNT(*) AS n FROM applications a WHERE 1 = 1 ${statusFilter}
    `);

    return {
      items: rows.map((row) => ({
        id: row.id,
        jobId: row.job_id,
        status: row.status as ApplicationStatus,
        appliedAt: row.applied_at,
        resumeId: row.resume_id,
        resumeVariant: row.resume_variant as ResumeVariant | null,
        notes: row.notes,
        outcome: row.outcome,
        lastStatusChangeAt: row.last_status_change_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        job: {
          id: row.job_id,
          title: row.jobTitle,
          companyName: row.jobCompany,
          applyUrl: row.jobApplyUrl,
          score: row.jobScore,
          locationLabel: row.jobLocation ?? '—',
        },
      })),
      total: totalRow?.n ?? 0,
    };
  }

  countByStatus(): Record<string, number> {
    const rows = this.db.all<{ status: string; n: number }>(
      sql`SELECT status, COUNT(*) AS n FROM applications GROUP BY status`,
    );
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }

  countAppliedSince(iso: string): number {
    const row = this.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM applications WHERE applied_at IS NOT NULL AND applied_at >= ${iso}`,
    );
    return row?.n ?? 0;
  }

  /** Applications that have ever reached an interview stage. */
  countReachedInterview(): number {
    const row = this.db.get<{ n: number }>(sql`
      SELECT COUNT(DISTINCT e.application_id) AS n
      FROM application_events e
      WHERE e.to_status IN ${INTERVIEW_STATUSES}
    `);
    return row?.n ?? 0;
  }

  count(): number {
    const row = this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM applications`);
    return row?.n ?? 0;
  }

  allForExport(): Record<string, unknown>[] {
    return this.db.all<Record<string, unknown>>(sql`
      SELECT a.id, e.display_name AS company, j.title, a.status,
             a.applied_at AS appliedAt, a.resume_variant AS resumeVariant,
             a.outcome, a.notes, m.score, m.primary_role_family AS roleFamily,
             j.remote_type AS remote, j.location_raw AS location,
             j.salary_annual_min AS salaryMin, j.salary_annual_max AS salaryMax,
             j.apply_url AS applyUrl, a.created_at AS createdAt
      FROM applications a
      JOIN jobs j ON j.id = a.job_id
      JOIN employers e ON e.id = j.employer_id
      LEFT JOIN job_matches m ON m.job_id = j.id
      ORDER BY a.created_at DESC
    `);
  }
}

interface ApplicationJoinRow {
  id: number;
  job_id: number;
  status: string;
  applied_at: string | null;
  resume_id: number | null;
  resume_variant: string | null;
  notes: string | null;
  outcome: string | null;
  last_status_change_at: string;
  created_at: string;
  updated_at: string;
  jobTitle: string;
  jobCompany: string;
  jobApplyUrl: string;
  jobLocation: string | null;
  jobScore: number | null;
}

export class FeedbackRepository {
  constructor(private readonly db: JobOsDatabase) {}

  get(jobId: number): JobFeedback | null {
    const row = this.db.select().from(jobFeedback).where(eq(jobFeedback.jobId, jobId)).get();
    return row
      ? {
          id: row.id,
          jobId: row.jobId,
          sentiment: row.sentiment as 'like' | 'dislike' | null,
          skipReason: row.skipReason,
          scoreAdjustment: row.scoreAdjustment,
          notes: row.notes,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        }
      : null;
  }

  save(input: {
    jobId: number;
    sentiment?: 'like' | 'dislike' | null;
    skipReason?: string | null;
    scoreAdjustment?: number;
    notes?: string | null;
  }): JobFeedback {
    const existing = this.get(input.jobId);
    const timestamp = nowIso();
    const values = {
      jobId: input.jobId,
      sentiment: input.sentiment !== undefined ? input.sentiment : (existing?.sentiment ?? null),
      skipReason:
        input.skipReason !== undefined ? input.skipReason : (existing?.skipReason ?? null),
      scoreAdjustment:
        input.scoreAdjustment !== undefined
          ? input.scoreAdjustment
          : (existing?.scoreAdjustment ?? 0),
      notes: input.notes !== undefined ? input.notes : (existing?.notes ?? null),
      updatedAt: timestamp,
    };

    this.db
      .insert(jobFeedback)
      .values(values)
      .onConflictDoUpdate({ target: jobFeedback.jobId, set: values })
      .run();
    return this.get(input.jobId)!;
  }

  recentSkipReasons(limit = 20): { reason: string; n: number }[] {
    return this.db.all<{ reason: string; n: number }>(sql`
      SELECT skip_reason AS reason, COUNT(*) AS n
      FROM job_feedback
      WHERE skip_reason IS NOT NULL AND skip_reason != ''
      GROUP BY skip_reason
      ORDER BY n DESC
      LIMIT ${limit}
    `);
  }

  listAll(): JobFeedback[] {
    return this.db
      .select()
      .from(jobFeedback)
      .orderBy(desc(jobFeedback.updatedAt))
      .all()
      .map((row) => ({
        id: row.id,
        jobId: row.jobId,
        sentiment: row.sentiment as 'like' | 'dislike' | null,
        skipReason: row.skipReason,
        scoreAdjustment: row.scoreAdjustment,
        notes: row.notes,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }));
  }
}
