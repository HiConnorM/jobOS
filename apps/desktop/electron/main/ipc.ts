import { dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type {
  AppSettings,
  CompanySourceInput,
  IpcChannel,
  IpcContract,
  IpcEventName,
  IpcEvents,
  Logger,
} from '@jobos/shared';
import {
  AppError,
  APPLICATION_STATUS_LABELS,
  DEFAULT_SCORE_WEIGHTS,
  IPC_CHANNELS,
  IPC_PARAM_SCHEMAS,
  ROLE_FAMILY_LABELS,
  errorMessage,
  formatSalaryRange,
} from '@jobos/shared';
import type { JobOsStore } from '@jobos/database';
import { databaseSizeBytes } from '@jobos/database';
import { STARTER_COMPANY_REGISTRY, adapterOptions } from '@jobos/job-sources';
import { importResumeFile } from '@jobos/resume';
import { buildSeedAnswers, prepareApplication } from '@jobos/application-assistant';
import type { Scanner } from './services/scanner.js';
import type { JobScorer } from './services/scorer.js';
import type { ScanScheduler } from './services/scheduler.js';
import { OllamaProvider, disabledAIStatus } from './services/ai-provider.js';
import {
  exportApplicationsCsv,
  exportDatabase,
  exportJobsCsv,
  exportJson,
} from './services/exporter.js';

export interface IpcContext {
  store: JobOsStore;
  scanner: Scanner;
  scorer: JobScorer;
  scheduler: ScanScheduler;
  logger: Logger;
  appVersion: string;
  getWindow: () => BrowserWindow | null;
}

type Handler<K extends IpcChannel> = (
  params: IpcContract[K]['params'],
  context: IpcContext,
) => Promise<IpcContract[K]['result']> | IpcContract[K]['result'];

type HandlerMap = { [K in IpcChannel]: Handler<K> };

/**
 * Register every IPC handler.
 *
 * Two invariants hold for the whole surface:
 *  1. only channels named in `IPC_CHANNELS` are registered, so the renderer
 *     cannot reach anything not in the reviewed contract;
 *  2. every payload is validated with its zod schema before a handler runs.
 *
 * Handler errors are converted to a plain, serialisable shape — an Error thrown
 * across IPC loses its type and arrives as an unhelpful string otherwise.
 */
export function registerIpcHandlers(context: IpcContext): void {
  const handlers = buildHandlers();

  for (const channel of IPC_CHANNELS) {
    ipcMain.handle(channel, async (_event, rawParams: unknown) => {
      const schema = IPC_PARAM_SCHEMAS[channel];
      const parsed = schema.safeParse(rawParams ?? undefined);

      if (!parsed.success) {
        context.logger.warn('Rejected an invalid IPC payload', {
          channel,
          issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).slice(0, 5),
        });
        throw serializeError(
          new AppError('VALIDATION', `Invalid request for ${channel}`, {
            issues: parsed.error.issues.slice(0, 5),
          }),
        );
      }

      try {
        const handler = handlers[channel] as Handler<typeof channel>;
        return await handler(parsed.data as IpcContract[typeof channel]['params'], context);
      } catch (err) {
        const appError = AppError.from(err);
        // Validation problems are the user's input; anything else is a defect.
        if (appError.code === 'INTERNAL' || appError.code === 'DATABASE') {
          context.logger.error('IPC handler failed', { channel, error: appError.message });
        } else {
          context.logger.warn('IPC handler rejected', {
            channel,
            code: appError.code,
            error: appError.message,
          });
        }
        throw serializeError(appError);
      }
    });
  }

  context.logger.info('IPC handlers registered', { channels: IPC_CHANNELS.length });
}

export function unregisterIpcHandlers(): void {
  for (const channel of IPC_CHANNELS) ipcMain.removeHandler(channel);
}

/** Electron flattens thrown errors; carry the code through explicitly. */
function serializeError(error: AppError): Error {
  const wrapped = new Error(`${error.code}: ${error.message}`);
  wrapped.name = 'JobOsError';
  return wrapped;
}

export function sendEvent<E extends IpcEventName>(
  window: BrowserWindow | null,
  event: E,
  payload: IpcEvents[E],
): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send(event, payload);
}

// ---------------------------------------------------------------------------

function buildHandlers(): HandlerMap {
  return {
    // ---- Settings -------------------------------------------------------
    'settings:get': (_p, { store }) => store.settings.getAll(),

    'settings:update': (patch, { store, scheduler, scorer, getWindow }) => {
      const before = store.settings.getAll();
      const updated = store.settings.update(patch as Partial<AppSettings>);

      if (patch.scanInterval && patch.scanInterval !== before.scanInterval) {
        scheduler.reschedule();
      }
      // Weight or metro changes invalidate every stored score.
      const weightsChanged =
        patch.scoreWeights &&
        JSON.stringify(patch.scoreWeights) !== JSON.stringify(before.scoreWeights);
      const metrosChanged =
        patch.metroAreas && JSON.stringify(patch.metroAreas) !== JSON.stringify(before.metroAreas);
      if (weightsChanged || metrosChanged) {
        scorer.scoreAll();
        sendEvent(getWindow(), 'jobs:changed', { reason: 'score' });
      }

      sendEvent(getWindow(), 'settings:changed', updated);
      return updated;
    },

    // ---- Onboarding -----------------------------------------------------
    'onboarding:status': (_p, { store }) => {
      const settings = store.settings.getAll();
      return {
        complete: settings.onboardingComplete,
        hasResume: store.resumes.count() > 0,
        hasProfile: store.candidate.getProfileId() !== null,
        hasCompanies: store.companies.count() > 0,
      };
    },

    'onboarding:complete': (_p, { store, scheduler }) => {
      const updated = store.settings.update({ onboardingComplete: true });
      scheduler.reschedule();
      return updated;
    },

    'onboarding:loadStarterRegistry': (_p, { store, logger }) => {
      const result = store.companies.importMany(STARTER_COMPANY_REGISTRY);
      logger.info('Starter registry loaded', result);
      return { added: result.added, skipped: result.skipped };
    },

    // ---- Resumes --------------------------------------------------------
    'resume:pickFile': async (_p, { getWindow }) => {
      const window = getWindow();
      const result = await dialog.showOpenDialog(window ?? undefined!, {
        title: 'Select your resume',
        properties: ['openFile'],
        filters: [{ name: 'Resume', extensions: ['pdf', 'txt', 'md'] }],
      });
      const path = result.filePaths[0];
      if (result.canceled || !path) return null;
      return { path, filename: basename(path) };
    },

    'resume:import': async ({ path, variant, label }, { store, scorer, logger, getWindow }) => {
      const imported = await importResumeFile(path);
      const existingProfile = store.candidate.getProfileId();

      // The first import establishes the profile; later ones only register the
      // file, so re-importing a variant never overwrites reviewed facts.
      if (!existingProfile) {
        store.candidate.saveDossier(imported.dossier);
        const seeds = buildSeedAnswers(imported.dossier.profile);
        for (const seed of seeds) store.savedAnswers.save(seed);
        logger.info('Candidate profile created from resume', {
          skills: imported.dossier.skills.length,
          experiences: imported.dossier.experiences.length,
          warnings: imported.warnings.length,
        });
      }

      const resume = store.resumes.add({
        filename: imported.filename,
        variant,
        path: imported.path,
        hash: imported.hash,
        label: label ?? null,
      });

      scorer.scoreAll();
      sendEvent(getWindow(), 'jobs:changed', { reason: 'score' });

      const dossier = store.candidate.getDossier();
      if (!dossier) throw new AppError('INTERNAL', 'Profile could not be read back after import');
      return { resume, dossier };
    },

    'resume:list': (_p, { store }) => store.resumes.list(),
    'resume:setActive': ({ id }, { store }) => store.resumes.setActive(id),
    'resume:delete': ({ id }, { store }) => store.resumes.delete(id),

    'resume:reveal': ({ id }, { store }) => {
      const resume = store.resumes.get(id);
      if (!resume) throw new AppError('NOT_FOUND', `Resume ${id} does not exist`);
      shell.showItemInFolder(resume.path);
      return true;
    },

    // ---- Candidate ------------------------------------------------------
    'candidate:get': (_p, { store }) => store.candidate.getDossier(),

    'candidate:updateProfile': (patch, { store, scorer, getWindow }) => {
      const dossier = store.candidate.updateProfile(patch as never);
      scorer.scoreAll();
      sendEvent(getWindow(), 'jobs:changed', { reason: 'score' });
      return dossier;
    },

    'candidate:saveSkills': ({ skills }, { store, scorer, getWindow }) => {
      const dossier = store.candidate.saveSkills(skills);
      scorer.scoreAll();
      sendEvent(getWindow(), 'jobs:changed', { reason: 'score' });
      return dossier;
    },

    'candidate:saveExperiences': ({ experiences }, { store }) =>
      store.candidate.saveExperiences(experiences),
    'candidate:saveProjects': ({ projects }, { store }) => store.candidate.saveProjects(projects),
    'candidate:saveEducation': ({ education }, { store, scorer, getWindow }) => {
      const dossier = store.candidate.saveEducation(education);
      // Degree status feeds hard-requirement penalties directly.
      scorer.scoreAll();
      sendEvent(getWindow(), 'jobs:changed', { reason: 'score' });
      return dossier;
    },

    // ---- Search profiles ------------------------------------------------
    'searchProfiles:list': (_p, { store }) => store.searchProfiles.list(),

    'searchProfiles:save': (input, { store, scorer, getWindow }) => {
      const profiles = store.searchProfiles.save(input as never);
      scorer.scoreAll();
      sendEvent(getWindow(), 'jobs:changed', { reason: 'score' });
      return profiles;
    },

    'searchProfiles:delete': ({ id }, { store }) => store.searchProfiles.delete(id),

    // ---- Companies ------------------------------------------------------
    'companies:list': (_p, { store }) => store.companies.list(),

    'companies:save': (input, { store }) => {
      store.companies.save(input as CompanySourceInput & { id?: number });
      return store.companies.list();
    },

    'companies:delete': ({ id }, { store, getWindow }) => {
      store.companies.delete(id);
      sendEvent(getWindow(), 'jobs:changed', { reason: 'scan' });
      return store.companies.list();
    },

    'companies:setEnabled': ({ id, enabled }, { store }) => {
      store.companies.setEnabled(id, enabled);
      return store.companies.list();
    },

    'companies:test': async ({ provider, identifier }, { scanner }) =>
      scanner.testSource(provider, identifier),

    'companies:scanOne': async ({ id }, { scanner, getWindow }) => {
      const summary = await scanner.run({ companyIds: [id] });
      sendEvent(getWindow(), 'jobs:changed', { reason: 'scan' });
      return summary;
    },

    'companies:import': ({ entries }, { store }) =>
      store.companies.importMany(entries as CompanySourceInput[]),

    'companies:importFile': async (_p, { store, getWindow }) => {
      const window = getWindow();
      const result = await dialog.showOpenDialog(window ?? undefined!, {
        title: 'Import company registry',
        properties: ['openFile'],
        filters: [{ name: 'Registry', extensions: ['json', 'csv'] }],
      });
      const path = result.filePaths[0];
      if (result.canceled || !path) return null;

      const text = await readFile(path, 'utf8');
      const entries = path.toLowerCase().endsWith('.csv')
        ? parseCompanyCsv(text)
        : parseCompanyJson(text);
      return store.companies.importMany(entries);
    },

    'companies:export': async (_p, { store, getWindow }) => {
      const path = await pickSavePath(getWindow(), 'jobos-companies.json', [
        { name: 'JSON', extensions: ['json'] },
      ]);
      if (!path) return null;
      const entries = store.companies.list().map((c) => ({
        name: c.name,
        provider: c.provider,
        identifier: c.identifier,
        markets: c.markets,
        industry: c.industry,
        careerPageUrl: c.careerPageUrl,
        enabled: c.enabled,
        notes: c.notes,
      }));
      const { writeFile } = await import('node:fs/promises');
      await writeFile(path, JSON.stringify(entries, null, 2), 'utf8');
      return { path };
    },

    // ---- Jobs -----------------------------------------------------------
    'jobs:query': (request, { store }) => store.jobs.query(request),
    'jobs:facets': ({ filter }, { store }) => store.jobs.facets(filter),
    'jobs:get': ({ id }, { store }) => store.jobs.getDetail(id),

    'jobs:rescoreAll': (_p, { scorer, getWindow }) => {
      const scored = scorer.scoreAll();
      sendEvent(getWindow(), 'jobs:changed', { reason: 'score' });
      return { scored };
    },

    'jobs:setFeedback': (input, { store, scorer, getWindow }) => {
      const feedback = store.feedback.save(input);
      // A manual adjustment changes the score, so re-run the pass.
      if (input.scoreAdjustment !== undefined) scorer.scoreAll();
      sendEvent(getWindow(), 'jobs:changed', { reason: 'feedback' });
      return feedback;
    },

    'jobs:openExternal': async ({ url }) => {
      // The schema has already restricted this to http(s).
      await shell.openExternal(url);
      return true;
    },

    // ---- Applications ---------------------------------------------------
    'applications:setStatus': (input, { store, getWindow }) => {
      const record = store.applications.setStatus(input);
      // Skipping a job also hides it from the queue.
      if (input.status === 'skipped') store.jobs.setHidden(input.jobId, true);
      else store.jobs.setHidden(input.jobId, false);
      sendEvent(getWindow(), 'jobs:changed', { reason: 'status' });
      return record;
    },

    'applications:list': (options, { store }) => store.applications.list(options),

    'applications:addNote': ({ jobId, note }, { store }) => store.applications.addNote(jobId, note),

    // ---- Scanning -------------------------------------------------------
    'scan:run': async (params, { scanner, getWindow }) => {
      const summary = await scanner.run(params ?? {});
      sendEvent(getWindow(), 'jobs:changed', { reason: 'scan' });
      sendEvent(getWindow(), 'scan:finished', summary);
      return summary;
    },

    'scan:cancel': (_p, { scanner }) => scanner.cancel(),

    'scan:status': (_p, { store, scanner, scheduler }) => ({
      running: scanner.isRunning,
      lastScanAt: store.scans.lastSuccessfulAt(),
      nextScanAt: scheduler.nextScanAt,
      progress: scanner.progress,
    }),

    'scan:history': ({ limit }, { store }) => store.scans.history(limit ?? 20),

    // ---- Dashboard ------------------------------------------------------
    'dashboard:summary': (_p, { store, scanner, scheduler }) => {
      const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
      const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();

      return {
        newJobsToday: store.jobs.countDiscoveredSince(dayAgo),
        newJobsThisWeek: store.jobs.countDiscoveredSince(weekAgo),
        highFitOpen: store.jobs.query({
          filter: { minScore: 80, statuses: ['discovered', 'saved', 'apply'] },
          sort: 'fit',
          limit: 1,
          offset: 0,
        }).total,
        applicationsThisWeek: store.applications.countAppliedSince(weekAgo),
        applicationsTotal: store.analytics.countApplied(),
        interviewsActive: store.analytics.countActiveInterviews(),
        offers: store.analytics.countByStatus('offer'),
        tierCounts: store.jobs.tierCounts({}),
        recentJobs: store.jobs.query({ filter: {}, sort: 'newest', limit: 8, offset: 0 }).items,
        lastScanAt: store.scans.lastSuccessfulAt(),
        nextScanAt: scheduler.nextScanAt,
        scanRunning: scanner.isRunning,
        activeJobs: store.jobs.count(true),
        totalJobs: store.jobs.count(),
        companiesEnabled: store.companies.countEnabled(),
      };
    },

    // ---- Analytics ------------------------------------------------------
    'analytics:overview': (_p, { store }) => store.analytics.overview(),
    'analytics:missingSkills': ({ minScore, limit }, { store }) =>
      store.matches.missingSkillStats(minScore ?? 80, limit ?? 25),
    'analytics:metros': ({ minScore }, { store }) =>
      store.analytics.metroOpportunities(store.settings.getAll().metroAreas, minScore ?? 70),

    // ---- Saved answers --------------------------------------------------
    'savedAnswers:list': (_p, { store }) => store.savedAnswers.list(),
    'savedAnswers:save': (input, { store }) => store.savedAnswers.save(input),
    'savedAnswers:delete': ({ id }, { store }) => store.savedAnswers.delete(id),

    'savedAnswers:prepare': ({ jobId }, { store }) => {
      const job = store.jobs.getDetail(jobId);
      if (!job) throw new AppError('NOT_FOUND', `Job ${jobId} does not exist`);

      const variant = job.match?.recommendedResumeVariant ?? null;
      return prepareApplication({
        applyUrl: job.applyUrl,
        recommendedResumeVariant: variant,
        recommendedResume: variant ? store.resumes.forVariant(variant) : null,
        savedAnswers: store.savedAnswers.list(),
        lookup: (question) => store.savedAnswers.findForQuestion(question),
      });
    },

    // ---- Diagnostics ----------------------------------------------------
    'diagnostics:info': async (_p, { store, appVersion }) => {
      const settings = store.settings.getAll();
      const ai =
        settings.aiProvider === 'ollama'
          ? await new OllamaProvider(
              settings.aiBaseUrl,
              settings.aiModel,
              store.logs as never,
            ).status()
          : disabledAIStatus;

      return {
        appVersion,
        electronVersion: process.versions.electron ?? 'unknown',
        nodeVersion: process.versions.node,
        chromeVersion: process.versions.chrome ?? 'unknown',
        platform: process.platform,
        databasePath: store.path,
        databaseSizeBytes: databaseSizeBytes(store.db),
        jobCount: store.jobs.count(),
        activeJobCount: store.jobs.count(true),
        companyCount: store.companies.count(),
        applicationCount: store.applications.count(),
        logCount: store.logs.count(),
        aiProviderAvailable: ai.available,
        aiProviderLabel:
          ai.provider === 'none' ? 'Not configured' : `${ai.provider} (${ai.model ?? 'no model'})`,
      };
    },

    'diagnostics:logs': (options, { store }) => store.logs.list(options),
    'diagnostics:clearLogs': (_p, { store }) => {
      store.logs.clear();
      return true;
    },

    // ---- Export ---------------------------------------------------------
    'export:database': async (_p, { store, getWindow }) => {
      const path = await pickSavePath(getWindow(), 'jobos-backup.db', [
        { name: 'SQLite database', extensions: ['db', 'sqlite'] },
      ]);
      if (!path) return null;
      await exportDatabase(store, path);
      return { path };
    },

    'export:jobsCsv': async (_p, { store, getWindow }) => {
      const path = await pickSavePath(getWindow(), 'jobos-jobs.csv', [
        { name: 'CSV', extensions: ['csv'] },
      ]);
      if (!path) return null;
      const rows = await exportJobsCsv(store, path);
      return { path, rows };
    },

    'export:applicationsCsv': async (_p, { store, getWindow }) => {
      const path = await pickSavePath(getWindow(), 'jobos-applications.csv', [
        { name: 'CSV', extensions: ['csv'] },
      ]);
      if (!path) return null;
      const rows = await exportApplicationsCsv(store, path);
      return { path, rows };
    },

    'export:json': async (_p, { store, getWindow }) => {
      const path = await pickSavePath(getWindow(), 'jobos-export.json', [
        { name: 'JSON', extensions: ['json'] },
      ]);
      if (!path) return null;
      await exportJson(store, path);
      return { path };
    },

    // ---- AI -------------------------------------------------------------
    'ai:status': async (_p, { store, logger }) => {
      const settings = store.settings.getAll();
      if (settings.aiProvider !== 'ollama') return disabledAIStatus;
      return new OllamaProvider(settings.aiBaseUrl, settings.aiModel, logger).status();
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function pickSavePath(
  window: BrowserWindow | null,
  defaultName: string,
  filters: { name: string; extensions: string[] }[],
): Promise<string | null> {
  const result = await dialog.showSaveDialog(window ?? undefined!, {
    defaultPath: defaultName,
    filters,
  });
  return result.canceled || !result.filePath ? null : result.filePath;
}

const VALID_PROVIDERS = new Set(adapterOptions().map((a) => a.id as string));

function parseCompanyJson(text: string): CompanySourceInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError('VALIDATION', 'That file is not valid JSON');
  }
  const entries = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { companies?: unknown })?.companies)
      ? (parsed as { companies: unknown[] }).companies
      : [];
  if (entries.length === 0)
    throw new AppError('VALIDATION', 'No company entries found in that file');

  return entries
    .filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
    .map(toCompanyInput)
    .filter((e): e is CompanySourceInput => e !== null);
}

function parseCompanyCsv(text: string): CompanySourceInput[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2)
    throw new AppError('VALIDATION', 'The CSV needs a header row and at least one entry');

  const header = splitCsvLine(lines[0]!).map((h) => h.trim().toLowerCase());
  const rows: CompanySourceInput[] = [];

  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const record: Record<string, unknown> = {};
    header.forEach((key, index) => {
      record[key] = cells[index]?.trim() ?? '';
    });
    if (typeof record.markets === 'string' && record.markets) {
      record.markets = record.markets.split(/\s*[;|]\s*/).filter(Boolean);
    }
    if (typeof record.enabled === 'string') {
      record.enabled = record.enabled.toLowerCase() !== 'false';
    }
    const entry = toCompanyInput(record);
    if (entry) rows.push(entry);
  }

  if (rows.length === 0) throw new AppError('VALIDATION', 'No usable rows found in that CSV');
  return rows;
}

function toCompanyInput(record: Record<string, unknown>): CompanySourceInput | null {
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const provider = typeof record.provider === 'string' ? record.provider.trim().toLowerCase() : '';
  const identifier = typeof record.identifier === 'string' ? record.identifier.trim() : '';
  if (!name || !identifier || !VALID_PROVIDERS.has(provider)) return null;

  return {
    name,
    provider: provider as CompanySourceInput['provider'],
    identifier,
    markets: Array.isArray(record.markets)
      ? record.markets.filter((m): m is string => typeof m === 'string')
      : [],
    industry: typeof record.industry === 'string' && record.industry ? record.industry : null,
    careerPageUrl:
      typeof record.careerpageurl === 'string' && record.careerpageurl
        ? record.careerpageurl
        : null,
    enabled: record.enabled !== false,
    notes: typeof record.notes === 'string' && record.notes ? record.notes : null,
  };
}

/** Minimal RFC-4180 splitter: handles quoted fields and doubled quotes. */
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

export {
  DEFAULT_SCORE_WEIGHTS,
  ROLE_FAMILY_LABELS,
  APPLICATION_STATUS_LABELS,
  formatSalaryRange,
  errorMessage,
};
