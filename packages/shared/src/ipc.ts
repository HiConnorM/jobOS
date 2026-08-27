import type { AppSettings, JobQuery, SearchProfile } from './types/search.js';
import type {
  CandidateDossier,
  CandidateEducation,
  CandidateExperience,
  CandidateProfile,
  CandidateProject,
  CandidateSkill,
  ResumeRecord,
  ResumeVariant,
} from './types/candidate.js';
import type { CompanySource, CompanySourceInput, ScanRunSummary } from './types/company.js';
import type {
  ApplicationRecord,
  ApplicationStatus,
  JobFeedback,
  SavedAnswer,
} from './types/application.js';
import type { LogEntry, LogLevel } from './types/logging.js';
import type {
  AnalyticsOverview,
  DashboardSummary,
  DiagnosticsInfo,
  JobDetail,
  JobFacets,
  JobQueryResult,
  MetroOpportunity,
  MissingSkillStat,
  ScanProgressEvent,
  SourceTestResult,
} from './types/views.js';

/**
 * The complete main↔renderer surface.
 *
 * Every channel is listed here and nowhere else: the preload builds its
 * allowlist from `IPC_CHANNELS`, and the main process refuses any channel not
 * in this map. Adding a capability therefore requires touching this contract,
 * which keeps the privileged surface reviewable.
 */
export interface IpcContract {
  'settings:get': { params: void; result: AppSettings };
  'settings:update': { params: Partial<AppSettings>; result: AppSettings };

  'onboarding:status': {
    params: void;
    result: { complete: boolean; hasResume: boolean; hasProfile: boolean; hasCompanies: boolean };
  };
  'onboarding:complete': { params: void; result: AppSettings };
  'onboarding:loadStarterRegistry': { params: void; result: { added: number; skipped: number } };

  'resume:pickFile': { params: void; result: { path: string; filename: string } | null };
  'resume:import': {
    params: { path: string; variant: ResumeVariant; label?: string };
    result: { resume: ResumeRecord; dossier: CandidateDossier };
  };
  'resume:list': { params: void; result: ResumeRecord[] };
  'resume:setActive': { params: { id: number }; result: ResumeRecord[] };
  'resume:delete': { params: { id: number }; result: ResumeRecord[] };
  'resume:reveal': { params: { id: number }; result: boolean };

  'candidate:get': { params: void; result: CandidateDossier | null };
  'candidate:updateProfile': { params: Partial<CandidateProfile>; result: CandidateDossier };
  'candidate:saveSkills': { params: { skills: CandidateSkill[] }; result: CandidateDossier };
  'candidate:saveExperiences': {
    params: { experiences: CandidateExperience[] };
    result: CandidateDossier;
  };
  'candidate:saveProjects': { params: { projects: CandidateProject[] }; result: CandidateDossier };
  'candidate:saveEducation': {
    params: { education: CandidateEducation[] };
    result: CandidateDossier;
  };

  'searchProfiles:list': { params: void; result: SearchProfile[] };
  'searchProfiles:save': {
    params: Partial<SearchProfile> & { name: string };
    result: SearchProfile[];
  };
  'searchProfiles:delete': { params: { id: number }; result: SearchProfile[] };

  'companies:list': { params: void; result: CompanySource[] };
  'companies:save': { params: CompanySourceInput & { id?: number }; result: CompanySource[] };
  'companies:delete': { params: { id: number }; result: CompanySource[] };
  'companies:setEnabled': { params: { id: number; enabled: boolean }; result: CompanySource[] };
  'companies:test': { params: { provider: string; identifier: string }; result: SourceTestResult };
  'companies:scanOne': { params: { id: number }; result: ScanRunSummary };
  'companies:import': {
    params: { entries: CompanySourceInput[] };
    result: { added: number; skipped: number; errors: string[] };
  };
  'companies:importFile': {
    params: void;
    result: { added: number; skipped: number; errors: string[] } | null;
  };
  'companies:export': { params: void; result: { path: string } | null };

  'jobs:query': { params: JobQuery; result: JobQueryResult };
  'jobs:facets': { params: { filter: JobQuery['filter'] }; result: JobFacets };
  'jobs:get': { params: { id: number }; result: JobDetail | null };
  'jobs:rescoreAll': { params: void; result: { scored: number } };
  'jobs:setFeedback': {
    params: {
      jobId: number;
      sentiment?: 'like' | 'dislike' | null;
      skipReason?: string | null;
      scoreAdjustment?: number;
      notes?: string | null;
    };
    result: JobFeedback | null;
  };
  'jobs:openExternal': { params: { url: string }; result: boolean };

  'applications:setStatus': {
    params: {
      jobId: number;
      status: ApplicationStatus;
      note?: string;
      resumeId?: number | null;
      appliedAt?: string | null;
      outcome?: string | null;
    };
    result: ApplicationRecord;
  };
  'applications:list': {
    params: { statuses?: ApplicationStatus[]; limit?: number; offset?: number };
    result: {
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
    };
  };
  'applications:addNote': { params: { jobId: number; note: string }; result: ApplicationRecord };

  'scan:run': { params: { companyIds?: number[] } | void; result: ScanRunSummary };
  'scan:cancel': { params: void; result: boolean };
  'scan:status': {
    params: void;
    result: {
      running: boolean;
      lastScanAt: string | null;
      nextScanAt: string | null;
      progress: ScanProgressEvent | null;
    };
  };
  'scan:history': { params: { limit?: number }; result: ScanRunSummary[] };

  'dashboard:summary': { params: void; result: DashboardSummary };

  'analytics:overview': { params: void; result: AnalyticsOverview };
  'analytics:missingSkills': {
    params: { minScore?: number; limit?: number };
    result: MissingSkillStat[];
  };
  'analytics:metros': { params: { minScore?: number }; result: MetroOpportunity[] };

  'savedAnswers:list': { params: void; result: SavedAnswer[] };
  'savedAnswers:save': {
    params: {
      id?: number;
      questionText: string;
      answer: string;
      allowsCustomization?: boolean;
      category?: string | null;
      isSensitive?: boolean;
    };
    result: SavedAnswer[];
  };
  'savedAnswers:delete': { params: { id: number }; result: SavedAnswer[] };
  'savedAnswers:prepare': {
    params: { jobId: number };
    result: {
      matched: { question: string; answer: string; source: 'saved' }[];
      unmatched: { question: string; reason: string }[];
      recommendedResumeVariant: ResumeVariant | null;
      recommendedResume: ResumeRecord | null;
      applyUrl: string;
    };
  };

  'diagnostics:info': { params: void; result: DiagnosticsInfo };
  'diagnostics:logs': {
    params: { level?: LogLevel; limit?: number; scope?: string };
    result: LogEntry[];
  };
  'diagnostics:clearLogs': { params: void; result: boolean };

  'export:database': { params: void; result: { path: string } | null };
  'export:jobsCsv': { params: void; result: { path: string; rows: number } | null };
  'export:applicationsCsv': { params: void; result: { path: string; rows: number } | null };
  'export:json': { params: void; result: { path: string } | null };

  'ai:status': {
    params: void;
    result: { available: boolean; provider: string; model: string | null; error: string | null };
  };
}

export type IpcChannel = keyof IpcContract;

/**
 * The authoritative channel allowlist. Kept as a runtime array (not derived
 * from the type) because the preload needs it at runtime to build the bridge.
 */
export const IPC_CHANNELS = [
  'settings:get',
  'settings:update',
  'onboarding:status',
  'onboarding:complete',
  'onboarding:loadStarterRegistry',
  'resume:pickFile',
  'resume:import',
  'resume:list',
  'resume:setActive',
  'resume:delete',
  'resume:reveal',
  'candidate:get',
  'candidate:updateProfile',
  'candidate:saveSkills',
  'candidate:saveExperiences',
  'candidate:saveProjects',
  'candidate:saveEducation',
  'searchProfiles:list',
  'searchProfiles:save',
  'searchProfiles:delete',
  'companies:list',
  'companies:save',
  'companies:delete',
  'companies:setEnabled',
  'companies:test',
  'companies:scanOne',
  'companies:import',
  'companies:importFile',
  'companies:export',
  'jobs:query',
  'jobs:facets',
  'jobs:get',
  'jobs:rescoreAll',
  'jobs:setFeedback',
  'jobs:openExternal',
  'applications:setStatus',
  'applications:list',
  'applications:addNote',
  'scan:run',
  'scan:cancel',
  'scan:status',
  'scan:history',
  'dashboard:summary',
  'analytics:overview',
  'analytics:missingSkills',
  'analytics:metros',
  'savedAnswers:list',
  'savedAnswers:save',
  'savedAnswers:delete',
  'savedAnswers:prepare',
  'diagnostics:info',
  'diagnostics:logs',
  'diagnostics:clearLogs',
  'export:database',
  'export:jobsCsv',
  'export:applicationsCsv',
  'export:json',
  'ai:status',
] as const satisfies readonly IpcChannel[];

/** Main → renderer push events. Also allowlisted in the preload. */
export interface IpcEvents {
  'scan:progress': ScanProgressEvent;
  'scan:finished': ScanRunSummary;
  'jobs:changed': { reason: 'scan' | 'score' | 'feedback' | 'status' };
  'settings:changed': AppSettings;
}

export type IpcEventName = keyof IpcEvents;

export const IPC_EVENTS = [
  'scan:progress',
  'scan:finished',
  'jobs:changed',
  'settings:changed',
] as const satisfies readonly IpcEventName[];

/** The typed API the preload exposes on `window.jobos`. */
export interface JobOsApi {
  invoke<K extends IpcChannel>(
    channel: K,
    ...args: IpcContract[K]['params'] extends void ? [] : [IpcContract[K]['params']]
  ): Promise<IpcContract[K]['result']>;
  on<E extends IpcEventName>(event: E, listener: (payload: IpcEvents[E]) => void): () => void;
  platform: NodeJS.Platform;
  appVersion: string;
}
