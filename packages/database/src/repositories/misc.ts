import type {
  LogEntry,
  LogLevel,
  RemotePreference,
  RoleFamily,
  SavedAnswer,
  ScanRunSummary,
  ScanSourceResult,
  SearchProfile,
  Seniority,
} from '@jobos/shared';
import { AppError, LOG_LEVEL_ORDER } from '@jobos/shared';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import { appLogs, savedAnswers, scanRuns, searchProfiles } from '../schema.js';
import { nowIso, parseJson, parseStringArray, stringifyJson } from '../json.js';

type SearchProfileRow = typeof searchProfiles.$inferSelect;

function toSearchProfile(row: SearchProfileRow): SearchProfile {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    metroIds: parseStringArray(row.metroIds),
    includeRemoteUs: row.includeRemoteUs,
    remotePreference: row.remotePreference as RemotePreference,
    roleFamilies: parseStringArray(row.roleFamilies) as RoleFamily[],
    minSalary: row.minSalary,
    preferredSalary: row.preferredSalary,
    ignoreUnknownSalary: row.ignoreUnknownSalary,
    maxSeniority: row.maxSeniority as Seniority | null,
    excludedTerms: parseStringArray(row.excludedTerms),
    excludedCompanies: parseStringArray(row.excludedCompanies),
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
  };
}

export class SearchProfileRepository {
  constructor(private readonly db: JobOsDatabase) {}

  list(): SearchProfile[] {
    return this.db
      .select()
      .from(searchProfiles)
      .orderBy(asc(searchProfiles.sortOrder), asc(searchProfiles.id))
      .all()
      .map(toSearchProfile);
  }

  /**
   * The profile scoring runs against.
   *
   * Scoring uses exactly one profile so a score is a single comparable number.
   * The first enabled profile wins; additional profiles exist to define
   * different search intents, and switching between them is an explicit act.
   */
  getActive(): SearchProfile | null {
    return this.list().find((p) => p.enabled) ?? this.list()[0] ?? null;
  }

  save(input: Partial<SearchProfile> & { name: string }): SearchProfile[] {
    const values = {
      name: input.name.trim(),
      enabled: input.enabled ?? true,
      metroIds: stringifyJson(input.metroIds ?? []),
      includeRemoteUs: input.includeRemoteUs ?? true,
      remotePreference: input.remotePreference ?? 'remote_preferred',
      roleFamilies: stringifyJson(input.roleFamilies ?? []),
      minSalary: input.minSalary ?? null,
      preferredSalary: input.preferredSalary ?? null,
      ignoreUnknownSalary: input.ignoreUnknownSalary ?? true,
      maxSeniority: input.maxSeniority ?? null,
      excludedTerms: stringifyJson(input.excludedTerms ?? []),
      excludedCompanies: stringifyJson(input.excludedCompanies ?? []),
      sortOrder: input.sortOrder ?? 0,
    };

    if (input.id !== undefined) {
      this.db.update(searchProfiles).set(values).where(eq(searchProfiles.id, input.id)).run();
    } else {
      this.db.insert(searchProfiles).values(values).run();
    }
    return this.list();
  }

  delete(id: number): SearchProfile[] {
    this.db.delete(searchProfiles).where(eq(searchProfiles.id, id)).run();
    return this.list();
  }

  count(): number {
    const row = this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM search_profiles`);
    return row?.n ?? 0;
  }
}

/**
 * Normalise a question into a key so "Are you authorized to work in the US?"
 * and "Are you legally authorized to work in the United States?" resolve to the
 * same saved answer.
 */
export function normalizeQuestionKey(question: string): string {
  const STOPWORDS = new Set([
    'a',
    'an',
    'the',
    'are',
    'is',
    'do',
    'does',
    'did',
    'you',
    'your',
    'yours',
    'we',
    'our',
    'to',
    'of',
    'in',
    'on',
    'for',
    'and',
    'or',
    'be',
    'been',
    'have',
    'has',
    'will',
    'would',
    'can',
    'could',
    'this',
    'that',
    'any',
    'please',
    'currently',
    'ever',
    'now',
    'if',
    'at',
    'with',
    'us',
    'united',
    'states',
    'usa',
    'legally',
    'currently',
  ]);
  const SYNONYMS: Record<string, string> = {
    authorized: 'authorization',
    authorised: 'authorization',
    authorization: 'authorization',
    sponsorship: 'sponsor',
    sponsoring: 'sponsor',
    require: 'sponsor',
    visa: 'sponsor',
    relocate: 'relocation',
    relocating: 'relocation',
    compensation: 'salary',
    pay: 'salary',
    expectations: 'expectation',
    expected: 'expectation',
    linkedin: 'linkedin',
    github: 'github',
    portfolio: 'portfolio',
    website: 'portfolio',
  };

  const tokens = question
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t))
    .map((t) => SYNONYMS[t] ?? t);

  return [...new Set(tokens)].sort().join('-').slice(0, 120) || 'unknown';
}

export class SavedAnswerRepository {
  constructor(private readonly db: JobOsDatabase) {}

  list(): SavedAnswer[] {
    return this.db
      .select()
      .from(savedAnswers)
      .orderBy(asc(savedAnswers.category), asc(savedAnswers.questionText))
      .all()
      .map((row) => ({
        id: row.id,
        questionKey: row.questionKey,
        questionText: row.questionText,
        answer: row.answer,
        allowsCustomization: row.allowsCustomization,
        category: row.category,
        isSensitive: row.isSensitive,
        lastUsedAt: row.lastUsedAt,
        updatedAt: row.updatedAt,
        createdAt: row.createdAt,
      }));
  }

  /** Look up an approved answer. Returns null rather than guessing. */
  findForQuestion(question: string): SavedAnswer | null {
    const key = normalizeQuestionKey(question);
    return this.list().find((a) => a.questionKey === key) ?? null;
  }

  save(input: {
    id?: number;
    questionText: string;
    answer: string;
    allowsCustomization?: boolean;
    category?: string | null;
    isSensitive?: boolean;
  }): SavedAnswer[] {
    const timestamp = nowIso();
    const values = {
      questionKey: normalizeQuestionKey(input.questionText),
      questionText: input.questionText.trim(),
      answer: input.answer,
      allowsCustomization: input.allowsCustomization ?? true,
      category: input.category ?? null,
      isSensitive: input.isSensitive ?? false,
      updatedAt: timestamp,
    };

    if (input.id !== undefined) {
      this.db.update(savedAnswers).set(values).where(eq(savedAnswers.id, input.id)).run();
    } else {
      this.db
        .insert(savedAnswers)
        .values(values)
        .onConflictDoUpdate({ target: savedAnswers.questionKey, set: values })
        .run();
    }
    return this.list();
  }

  markUsed(id: number): void {
    this.db.update(savedAnswers).set({ lastUsedAt: nowIso() }).where(eq(savedAnswers.id, id)).run();
  }

  delete(id: number): SavedAnswer[] {
    this.db.delete(savedAnswers).where(eq(savedAnswers.id, id)).run();
    return this.list();
  }
}

export class ScanRepository {
  constructor(private readonly db: JobOsDatabase) {}

  start(sourcesTotal: number): number {
    const row = this.db
      .insert(scanRuns)
      .values({ startedAt: nowIso(), status: 'running', sourcesTotal })
      .returning({ id: scanRuns.id })
      .get();
    return row.id;
  }

  finish(
    id: number,
    summary: {
      status: 'completed' | 'failed' | 'cancelled';
      sourcesSucceeded: number;
      sourcesFailed: number;
      jobsFetched: number;
      jobsAdded: number;
      jobsUpdated: number;
      jobsClosed: number;
      jobsPromoted: number;
      durationMs: number;
      results: ScanSourceResult[];
    },
  ): ScanRunSummary {
    this.db
      .update(scanRuns)
      .set({
        finishedAt: nowIso(),
        status: summary.status,
        sourcesSucceeded: summary.sourcesSucceeded,
        sourcesFailed: summary.sourcesFailed,
        jobsFetched: summary.jobsFetched,
        jobsAdded: summary.jobsAdded,
        jobsUpdated: summary.jobsUpdated,
        jobsClosed: summary.jobsClosed,
        jobsPromoted: summary.jobsPromoted,
        durationMs: summary.durationMs,
        results: stringifyJson(summary.results),
      })
      .where(eq(scanRuns.id, id))
      .run();

    const run = this.get(id);
    if (!run) throw new AppError('NOT_FOUND', `Scan run ${id} disappeared`);
    return run;
  }

  get(id: number): ScanRunSummary | null {
    const row = this.db.select().from(scanRuns).where(eq(scanRuns.id, id)).get();
    return row ? toScanSummary(row) : null;
  }

  history(limit = 20): ScanRunSummary[] {
    return this.db
      .select()
      .from(scanRuns)
      .orderBy(desc(scanRuns.startedAt))
      .limit(limit)
      .all()
      .map(toScanSummary);
  }

  lastSuccessfulAt(): string | null {
    const row = this.db.get<{ finishedAt: string | null }>(sql`
      SELECT finished_at AS finishedAt FROM scan_runs
      WHERE status = 'completed' ORDER BY finished_at DESC LIMIT 1
    `);
    return row?.finishedAt ?? null;
  }

  /** Clear a run left in 'running' by a crash, so the UI is never stuck. */
  reconcileInterrupted(): number {
    const result = this.db
      .update(scanRuns)
      .set({ status: 'failed', finishedAt: nowIso() })
      .where(eq(scanRuns.status, 'running'))
      .run();
    return result.changes;
  }
}

function toScanSummary(row: typeof scanRuns.$inferSelect): ScanRunSummary {
  return {
    id: row.id,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    status: row.status as ScanRunSummary['status'],
    sourcesTotal: row.sourcesTotal,
    sourcesSucceeded: row.sourcesSucceeded,
    sourcesFailed: row.sourcesFailed,
    jobsFetched: row.jobsFetched,
    jobsAdded: row.jobsAdded,
    jobsUpdated: row.jobsUpdated,
    jobsClosed: row.jobsClosed,
    jobsPromoted: row.jobsPromoted,
    durationMs: row.durationMs,
    results: parseJson<ScanSourceResult[]>(row.results, []),
  };
}

/** Rows kept in the local diagnostics table before the oldest are trimmed. */
const LOG_RETENTION_ROWS = 5000;

export class LogRepository {
  constructor(private readonly db: JobOsDatabase) {}

  append(entry: LogEntry): void {
    this.db
      .insert(appLogs)
      .values({
        level: entry.level,
        scope: entry.scope,
        message: entry.message,
        context: entry.context ? stringifyJson(entry.context) : null,
        createdAt: entry.createdAt,
      })
      .run();
  }

  list(options: { level?: LogLevel; limit?: number; scope?: string } = {}): LogEntry[] {
    const limit = options.limit ?? 300;
    const minLevel = options.level ? LOG_LEVEL_ORDER[options.level] : 0;
    const levels = (Object.keys(LOG_LEVEL_ORDER) as LogLevel[]).filter(
      (l) => LOG_LEVEL_ORDER[l] >= minLevel,
    );
    const scopeClause = options.scope ? sql`AND scope LIKE ${`${options.scope}%`}` : sql``;

    return this.db
      .all<{
        id: number;
        level: string;
        scope: string;
        message: string;
        context: string | null;
        created_at: string;
      }>(
        sql`
        SELECT id, level, scope, message, context, created_at
        FROM app_logs
        WHERE level IN ${levels} ${scopeClause}
        ORDER BY id DESC
        LIMIT ${limit}
      `,
      )
      .map((row) => ({
        id: row.id,
        level: row.level as LogLevel,
        scope: row.scope,
        message: row.message,
        context: row.context ? parseJson<Record<string, unknown>>(row.context, {}) : null,
        createdAt: row.created_at,
      }));
  }

  /** Keep the diagnostics table bounded; it is a rolling buffer, not an archive. */
  trim(retain = LOG_RETENTION_ROWS): number {
    const result = this.db.run(sql`
      DELETE FROM app_logs
      WHERE id NOT IN (SELECT id FROM app_logs ORDER BY id DESC LIMIT ${retain})
    `);
    return result.changes;
  }

  clear(): void {
    this.db.run(sql`DELETE FROM app_logs`);
  }

  count(): number {
    const row = this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM app_logs`);
    return row?.n ?? 0;
  }
}
