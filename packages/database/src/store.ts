import type BetterSqlite3 from 'better-sqlite3';
import type { JobOsDatabase, OpenedDatabase } from './client.js';
import { openDatabase, type OpenDatabaseOptions } from './client.js';
import { AnalyticsRepository, SourceAnalyticsRepository } from './repositories/analytics.js';
import { ApplicationRepository, FeedbackRepository } from './repositories/applications.js';
import { CandidateRepository, ResumeRepository } from './repositories/candidate.js';
import { EmployerRepository, SourceConfigRepository } from './repositories/sources.js';
import { JobRepository } from './repositories/jobs.js';
import { MatchRepository } from './repositories/matches.js';
import {
  LogRepository,
  SavedAnswerRepository,
  ScanRepository,
  SearchProfileRepository,
} from './repositories/misc.js';
import { SettingsRepository } from './repositories/settings.js';

/**
 * One handle over the local database and every repository.
 *
 * The main process constructs exactly one of these and passes it to the IPC
 * handlers and the scanner; nothing else opens the database file, which keeps
 * SQLite's single-writer model easy to reason about.
 */
export class JobOsStore {
  readonly db: JobOsDatabase;
  readonly path: string;
  readonly settings: SettingsRepository;
  readonly employers: EmployerRepository;
  readonly sources: SourceConfigRepository;
  readonly jobs: JobRepository;
  readonly matches: MatchRepository;
  readonly applications: ApplicationRepository;
  readonly feedback: FeedbackRepository;
  readonly candidate: CandidateRepository;
  readonly resumes: ResumeRepository;
  readonly searchProfiles: SearchProfileRepository;
  readonly savedAnswers: SavedAnswerRepository;
  readonly scans: ScanRepository;
  readonly logs: LogRepository;
  readonly analytics: AnalyticsRepository;
  readonly sourceAnalytics: SourceAnalyticsRepository;

  private readonly opened: OpenedDatabase;

  constructor(options: OpenDatabaseOptions) {
    this.opened = openDatabase(options);
    this.db = this.opened.db;
    this.path = this.opened.path;
    this.settings = new SettingsRepository(this.db);
    this.employers = new EmployerRepository(this.db);
    this.sources = new SourceConfigRepository(this.db, this.employers);
    this.jobs = new JobRepository(this.db);
    this.matches = new MatchRepository(this.db);
    this.applications = new ApplicationRepository(this.db);
    this.feedback = new FeedbackRepository(this.db);
    this.candidate = new CandidateRepository(this.db);
    this.resumes = new ResumeRepository(this.db);
    this.searchProfiles = new SearchProfileRepository(this.db);
    this.savedAnswers = new SavedAnswerRepository(this.db);
    this.scans = new ScanRepository(this.db);
    this.logs = new LogRepository(this.db);
    this.analytics = new AnalyticsRepository(this.db);
    this.sourceAnalytics = new SourceAnalyticsRepository(this.db);
  }

  get raw(): BetterSqlite3.Database {
    return this.opened.raw;
  }

  close(): void {
    this.opened.close();
  }
}

export function createStore(options: OpenDatabaseOptions): JobOsStore {
  return new JobOsStore(options);
}
