import { dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type {
  AppSettings,
  SourceConfigInput,
  IpcChannel,
  IpcContract,
  IpcEventName,
  IpcEvents,
  JobQuery,
  Logger,
  SourceKind,
  TailoredResume,
} from '@jobos/shared';
import {
  AppError,
  APPLICATION_STATUS_LABELS,
  DEFAULT_SCORE_WEIGHTS,
  IPC_CHANNELS,
  IPC_PARAM_SCHEMAS,
  ROLE_FAMILY_LABELS,
  SOURCE_PRIORITY,
  errorMessage,
  formatSalaryRange,
} from '@jobos/shared';
import type { JobOsStore } from '@jobos/database';
import { databaseSizeBytes } from '@jobos/database';
import {
  DISCOVERY_SOURCES,
  HttpClient,
  STARTER_REGISTRY,
  adapterOptions,
  discoverySearchUrl,
  identifyAts,
  parseBoardUrl,
  resolveCanonicalUrl,
} from '@jobos/job-sources';
import { importResumeFile, renderResumePdf } from '@jobos/resume';
import { buildSeedAnswers, prepareApplication, tailorResume } from '@jobos/application-assistant';
import {
  extractJobPostings,
  locationTextFromJsonLd,
  normalizeJob,
  workplaceTypeFromJsonLd,
} from '@jobos/job-sources';
import { shortHash } from '@jobos/shared/node';
import type { Scanner } from './services/scanner.js';
import type { SecretStore } from './services/secrets.js';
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
  secrets: SecretStore;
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
        hasSources: store.sources.count() > 0,
      };
    },

    'onboarding:complete': (_p, { store, scheduler }) => {
      const updated = store.settings.update({ onboardingComplete: true });
      scheduler.reschedule();
      return updated;
    },

    'onboarding:loadStarterRegistry': (_p, { store, logger }) => {
      const result = store.sources.importMany(STARTER_REGISTRY);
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

    // ---- Sources --------------------------------------------------------
    'sources:list': (_p, { store }) => store.sources.list(),

    'sources:save': (input, { store }) => {
      store.sources.save(input as SourceConfigInput & { id?: number });
      return store.sources.list();
    },

    'sources:delete': ({ id }, { store, getWindow }) => {
      store.sources.delete(id);
      sendEvent(getWindow(), 'jobs:changed', { reason: 'scan' });
      return store.sources.list();
    },

    'sources:setEnabled': ({ id, enabled }, { store }) => {
      store.sources.setEnabled(id, enabled);
      return store.sources.list();
    },

    'sources:test': async ({ provider, identifier }, { scanner }) =>
      scanner.testSource(provider, identifier),

    'sources:scanOne': async ({ id }, { scanner, getWindow }) => {
      const summary = await scanner.run({ sourceIds: [id] });
      sendEvent(getWindow(), 'jobs:changed', { reason: 'scan' });
      return summary;
    },

    'sources:import': ({ entries }, { store }) =>
      store.sources.importMany(entries as SourceConfigInput[]),

    'sources:importFile': async (_p, { store, getWindow }) => {
      const window = getWindow();
      const result = await dialog.showOpenDialog(window ?? undefined!, {
        title: 'Import source registry',
        properties: ['openFile'],
        filters: [{ name: 'Registry', extensions: ['json', 'csv'] }],
      });
      const path = result.filePaths[0];
      if (result.canceled || !path) return null;

      const text = await readFile(path, 'utf8');
      const entries = path.toLowerCase().endsWith('.csv')
        ? parseSourceCsv(text)
        : parseSourceJson(text);
      return store.sources.importMany(entries);
    },

    'sources:export': async (_p, { store, getWindow }) => {
      const path = await pickSavePath(getWindow(), 'jobos-sources.json', [
        { name: 'JSON', extensions: ['json'] },
      ]);
      if (!path) return null;
      const entries = store.sources.list().map((source) => ({
        name: source.name,
        provider: source.provider,
        sourceKind: source.sourceKind,
        identifier: source.identifier,
        markets: source.markets,
        priority: source.priority,
        enabled: source.enabled,
        attribution: source.attribution,
        notes: source.notes,
      }));
      const { writeFile } = await import('node:fs/promises');
      await writeFile(path, JSON.stringify(entries, null, 2), 'utf8');
      return { path };
    },

    'sources:providers': () => [
      ...adapterOptions().map((a) => ({
        id: a.id as string,
        label: a.label,
        identifierHint: a.identifierHint,
        sourceKind: providerKind(a.id as string),
      })),
      ...DISCOVERY_SOURCES.map((d) => ({
        id: d.id,
        label: d.label,
        identifierHint: 'Discovery source — opens a search, no automatic scan',
        sourceKind: 'discovery',
      })),
    ],

    'sources:parseUrl': ({ url }) => parseBoardUrl(url),

    'sources:openDiscovery': async ({ id, query }) => {
      // Opens the board's own search in the user's browser — JobOS never
      // crawls these, so this is the whole interaction.
      await shell.openExternal(discoverySearchUrl(id, query));
      return true;
    },

    'sources:resolveUrl': async ({ url }, { store, logger }) => {
      const http = buildHttpClient(store, logger);
      const resolution = await resolveCanonicalUrl(url, { http });
      return { ...resolution, atsProvider: resolution.atsProvider ?? null };
    },

    'sources:importJobUrl': async ({ url, sourceProvider }, context) =>
      importJobFromUrl(url, sourceProvider ?? 'linkedin_manual', context),

    'sources:importStructured': ({ payload }, context) => importStructuredJobs(payload, context),

    'employers:list': (_p, { store }) => store.employers.list(),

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
        sourcesEnabled: store.sources.countEnabled(),
      };
    },

    // ---- Analytics ------------------------------------------------------
    'analytics:overview': (_p, { store }) => store.analytics.overview(),
    'analytics:sources': (_p, { store }) => store.sourceAnalytics.performance(),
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

    // ---- Daily digest ---------------------------------------------------
    'digest:today': (params, { store }) => {
      const limit = params?.limit ?? 20;
      // The digest honours the active search profile, so "today's 20" means
      // twenty jobs the user actually wants rather than twenty of anything.
      const filter = activeProfileFilter(store);
      return {
        items: store.jobs.digest(limit, filter),
        pending: store.jobs.pendingDigestCount(filter),
        generatedAt: new Date().toISOString(),
      };
    },

    'digest:markSeen': ({ jobIds }, { store }) => ({
      marked: store.jobs.markDigested(jobIds),
    }),

    // ---- Resume tailoring -----------------------------------------------
    'tailor:preview': ({ jobId }, { store }) => buildTailoredResume(store, jobId),

    'tailor:export': async ({ jobId }, { store, getWindow }) => {
      const tailored = buildTailoredResume(store, jobId);
      const dossier = store.candidate.getDossier();
      if (!dossier) throw new AppError('VALIDATION', 'Import a resume first');

      const safe = (value: string): string =>
        value.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const filename =
        `${safe(dossier.profile.fullName)}-${safe(tailored.employerName)}-${safe(tailored.jobTitle)}.pdf`.slice(
          0,
          120,
        );

      const result = await dialog.showSaveDialog(getWindow() ?? undefined!, {
        title: 'Save tailored resume',
        defaultPath: filename,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (result.canceled || !result.filePath) return null;

      const pdf = renderResumePdf(
        {
          profile: dossier.profile,
          headline: tailored.headline,
          summary: tailored.summary,
          skills: tailored.skills,
          experiences: tailored.experiences,
          projects: tailored.projects.map((p: TailoredResume['projects'][number]) => ({
            name: p.name,
            technologies: p.technologies,
            highlights: p.highlights,
          })),
          education: dossier.education.map((e) => ({
            institution: e.institution,
            credential: e.credential,
            completed: e.completed,
          })),
        },
        `${dossier.profile.fullName} - ${tailored.jobTitle}`,
      );

      await writeFile(result.filePath, pdf);
      return { path: result.filePath, filename: basename(result.filePath) };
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
        configuredSourceCount: store.sources.count(),
        employerCount: store.employers.count(),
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

    'credentials:status': (_p, { secrets }) => secrets.status(),

    'credentials:setUsaJobs': (params, { secrets, scanner, store, logger }) => {
      secrets.setUsaJobs(params);
      // The running scanner holds its own copy, so it is refreshed here rather
      // than only at the next app start.
      scanner.setCredentials(secrets.read());

      // Keyed sources are seeded disabled so a first scan never reports a
      // failure the user cannot fix. Supplying a key turns them on; clearing it
      // turns them off again, rather than leaving them to fail every scan.
      for (const source of store.sources.list()) {
        if (source.provider === 'usajobs' && source.requiresApiKey) {
          store.sources.setEnabled(source.id, params !== null);
        }
      }

      logger.info(params ? 'Stored USAJOBS credentials' : 'Cleared USAJOBS credentials', {
        encrypted: secrets.isEncryptionAvailable(),
      });
      return secrets.status();
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The filter implied by the user's enabled search profiles.
 *
 * The digest is the one place where showing the wrong jobs is expensive — it is
 * meant to be the short list you work through, so an irrelevant entry costs
 * real attention rather than a scroll.
 */
function activeProfileFilter(store: JobOsStore): JobQuery['filter'] {
  const profiles = store.searchProfiles.list().filter((p) => p.enabled);
  if (profiles.length === 0) return {};

  const metroIds = [...new Set(profiles.flatMap((p) => p.metroIds))];
  const roleFamilies = [...new Set(profiles.flatMap((p) => p.roleFamilies))];
  const minSalary = profiles
    .map((p) => p.minSalary)
    .filter((v): v is number => v !== null)
    .reduce<number | null>((lowest, v) => (lowest === null ? v : Math.min(lowest, v)), null);

  return {
    ...(metroIds.length > 0 ? { metroIds } : {}),
    ...(roleFamilies.length > 0 ? { roleFamilies } : {}),
    ...(minSalary !== null ? { minSalary } : {}),
  };
}

/**
 * Assemble a tailored resume for one job.
 *
 * Requires a scored job: without the analysis there is nothing to tailor
 * *toward*, and guessing at requirements is exactly the shortcut that would
 * produce an inaccurate document.
 */
function buildTailoredResume(store: JobOsStore, jobId: number): TailoredResume {
  const job = store.jobs.getDetail(jobId);
  if (!job) throw new AppError('NOT_FOUND', `Job ${jobId} does not exist`);

  const dossier = store.candidate.getDossier();
  if (!dossier) {
    throw new AppError('VALIDATION', 'Import a resume before tailoring one');
  }
  if (!job.match) {
    throw new AppError(
      'VALIDATION',
      'This job has not been scored yet, so there is nothing to tailor toward',
    );
  }

  return tailorResume({
    jobId,
    jobTitle: job.title,
    employerName: job.employerName,
    analysis: job.match.analysis,
    dossier,
    variant: job.match.recommendedResumeVariant,
  });
}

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

const VALID_PROVIDERS = new Set<string>([
  ...adapterOptions().map((a) => a.id as string),
  ...DISCOVERY_SOURCES.map((d) => d.id),
]);

/** The source kind a provider implies, used when the caller does not say. */
function providerKind(provider: string): SourceKind {
  if (DISCOVERY_SOURCES.some((d) => d.id === provider)) return 'discovery';
  switch (provider) {
    case 'remoteok':
    case 'remotive':
    case 'jobicy':
    case 'usajobs':
      return 'aggregate_api';
    case 'weworkremotely':
    case 'generic_rss':
      return 'rss';
    case 'generic_jsonld':
      return 'jsonld_page';
    case 'custom_json':
      return 'json_feed';
    case 'indeed_import':
      return 'manual_import';
    default:
      return 'employer_ats';
  }
}

function buildHttpClient(store: JobOsStore, logger: Logger): HttpClient {
  const settings = store.settings.getAll();
  return new HttpClient({
    requestsPerMinute: settings.requestsPerMinute,
    onLog: (level, message, ctx) => logger[level](message, ctx),
  });
}

/**
 * Import a single job from a pasted URL.
 *
 * The URL is resolved to the employer's own posting where possible; where it
 * cannot be, the original is kept and the caller is told. This is the path for
 * LinkedIn, Wellfound, and anything else JobOS will not crawl — the user finds
 * the job, JobOS does the parsing and scoring.
 */
async function importJobFromUrl(
  url: string,
  sourceProvider: string,
  context: IpcContext,
): Promise<{ jobId: number; resolved: boolean; note: string }> {
  const { store, logger, scorer, getWindow } = context;
  const http = buildHttpClient(store, logger);
  const resolution = await resolveCanonicalUrl(url, { http });

  // Read the resolved page for JobPosting markup; that is what turns a bare
  // link into a scoreable job.
  let html = '';
  try {
    html = await http.fetchText(resolution.url, { immediate: true });
  } catch (err) {
    throw new AppError(
      'SOURCE_FETCH',
      `Could not read that page: ${err instanceof Error ? err.message : 'unknown error'}`,
    );
  }

  const postings = extractJobPostings(html);
  const posting = postings[0];
  if (!posting?.title) {
    throw new AppError(
      'SOURCE_PARSE',
      'That page carries no JobPosting markup, so JobOS cannot read the role from it. Try the employer’s own posting URL.',
    );
  }

  const employerName = posting.employerName ?? resolution.employerName;
  if (!employerName) {
    throw new AppError(
      'SOURCE_PARSE',
      'That page does not name the hiring employer, and JobOS will not guess one.',
    );
  }

  const settings = store.settings.getAll();
  const manualSource = ensureManualSource(store, sourceProvider);

  const normalized = normalizeJob({
    provider: manualSource.provider,
    externalId: `manual-${shortHash(resolution.url, 20)}`,
    employerName,
    employerCareerUrl: posting.employerUrl ?? null,
    sourceIdentifier: manualSource.identifier,
    title: posting.title,
    descriptionHtml: posting.descriptionHtml,
    locationRaw: locationTextFromJsonLd(posting),
    employmentTypeRaw: posting.employmentType,
    workplaceTypeRaw: workplaceTypeFromJsonLd(posting),
    structuredSalary: posting.salary,
    postedAt: posting.datePosted,
    applyUrl: posting.url ?? resolution.url,
    sourceUrl: resolution.url,
    metros: settings.metroAreas,
    // A manually imported employer posting is trustworthy; one still pointing
    // at an aggregator is not, so it keeps the lower manual priority.
    priority:
      resolution.confidence === 'high' ? SOURCE_PRIORITY.EMPLOYER_JSONLD : SOURCE_PRIORITY.MANUAL,
    opportunityClass: posting.opportunityClass,
    raw: posting,
  });

  const employer = store.employers.resolve({
    name: employerName,
    careerPageUrl: posting.employerUrl ?? null,
  });

  const result = store.jobs.upsert(normalized, {
    employerId: employer.id,
    sourceConfigId: manualSource.id,
    sourcePriority: normalized.priority ?? SOURCE_PRIORITY.MANUAL,
    metroIds: [
      ...new Set(
        normalized.locations.map((l) => l.metroId).filter((id): id is string => id !== null),
      ),
    ],
  });

  scorer.scoreAll();
  sendEvent(getWindow(), 'jobs:changed', { reason: 'scan' });

  return {
    jobId: result.jobId,
    resolved: resolution.resolved,
    note: resolution.resolved
      ? `Resolved to the employer posting (${resolution.note})`
      : resolution.note,
  };
}

/** Find or create the manual/discovery source a hand-imported job belongs to. */
function ensureManualSource(store: JobOsStore, provider: string) {
  const known = DISCOVERY_SOURCES.find((d) => d.id === provider);
  const existing = store.sources.findBySource(provider, provider);
  if (existing) return existing;
  return store.sources.save({
    name: known?.label ?? 'Manual import',
    provider: provider as SourceConfigInput['provider'],
    sourceKind: known ? 'discovery' : 'manual_import',
    identifier: provider,
    priority: SOURCE_PRIORITY.MANUAL,
    notes: known?.rationale ?? 'Jobs imported by URL.',
  });
}

/**
 * Structured import bridge.
 *
 * Accepts `{ source, jobs: [...] }` from anywhere the user legitimately
 * obtained results — the Indeed MCP connector through Claude, for example.
 * JobOS never scrapes Indeed, and this path requires nothing: it is a plain
 * JSON import that happens to have a convenient producer.
 *
 * Every field is validated, and any job whose URL resolves to an already
 * supported employer ATS is deduplicated against the canonical posting.
 */
function importStructuredJobs(
  payload: string,
  context: IpcContext,
): { added: number; skipped: number; errors: string[] } {
  const { store, scorer, getWindow } = context;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new AppError('VALIDATION', 'That is not valid JSON.');
  }

  const root = parsed as { source?: unknown; jobs?: unknown };
  const sourceName = typeof root.source === 'string' ? root.source : 'manual_import';
  const entries = Array.isArray(root.jobs) ? root.jobs : [];
  if (entries.length === 0) {
    throw new AppError('VALIDATION', 'No jobs found. Expected { "source": "...", "jobs": [...] }.');
  }

  const provider = sourceName === 'indeed' ? 'indeed_import' : 'indeed_import';
  const source = ensureManualSource(store, provider);
  const settings = store.settings.getAll();

  let added = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const entry of entries) {
    const job = entry as Record<string, unknown>;
    const title = typeof job.title === 'string' ? job.title.trim() : '';
    const employerName =
      typeof job.company === 'string'
        ? job.company.trim()
        : typeof job.employer === 'string'
          ? job.employer.trim()
          : '';
    const url = typeof job.url === 'string' ? job.url : '';

    if (!title || !employerName || !/^https?:\/\//i.test(url)) {
      errors.push(`Skipped an entry missing a title, employer, or valid URL.`);
      continue;
    }

    try {
      // If the URL is already an employer ATS posting, say so through priority
      // so the real posting wins when that board is scanned.
      const ats = identifyAts(url);
      const normalized = normalizeJob({
        provider: 'indeed_import',
        externalId: `import-${shortHash(url, 20)}`,
        employerName,
        sourceIdentifier: source.identifier,
        title,
        descriptionHtml: typeof job.description === 'string' ? job.description : null,
        locationRaw: typeof job.location === 'string' ? job.location : null,
        employmentTypeRaw: typeof job.employmentType === 'string' ? job.employmentType : null,
        workplaceTypeRaw: typeof job.remote === 'string' ? job.remote : null,
        structuredSalary: null,
        postedAt: typeof job.postedAt === 'string' ? job.postedAt : null,
        applyUrl: url,
        sourceUrl: url,
        metros: settings.metroAreas,
        priority: ats ? SOURCE_PRIORITY.EMPLOYER_ATS : SOURCE_PRIORITY.MANUAL,
        raw: job,
      });

      const employer = store.employers.resolve({ name: employerName });
      const result = store.jobs.upsert(normalized, {
        employerId: employer.id,
        sourceConfigId: source.id,
        sourcePriority: normalized.priority ?? SOURCE_PRIORITY.MANUAL,
        metroIds: [
          ...new Set(
            normalized.locations.map((l) => l.metroId).filter((id): id is string => id !== null),
          ),
        ],
      });
      if (result.outcome === 'added') added++;
      else skipped++;
    } catch (err) {
      errors.push(`${title}: ${err instanceof Error ? err.message : 'import failed'}`);
    }
  }

  scorer.scoreAll();
  sendEvent(getWindow(), 'jobs:changed', { reason: 'scan' });
  return { added, skipped, errors };
}

function parseSourceJson(text: string): SourceConfigInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError('VALIDATION', 'That file is not valid JSON');
  }
  const entries = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { sources?: unknown })?.sources)
      ? (parsed as { sources: unknown[] }).sources
      : Array.isArray((parsed as { companies?: unknown })?.companies)
        ? (parsed as { companies: unknown[] }).companies
        : [];
  if (entries.length === 0)
    throw new AppError('VALIDATION', 'No source entries found in that file');

  return entries
    .filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
    .map(toSourceInput)
    .filter((e): e is SourceConfigInput => e !== null);
}

function parseSourceCsv(text: string): SourceConfigInput[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new AppError('VALIDATION', 'The CSV needs a header row and at least one entry');
  }

  const header = splitCsvLine(lines[0]!).map((h) => h.trim().toLowerCase());
  const rows: SourceConfigInput[] = [];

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
    const entry = toSourceInput(record);
    if (entry) rows.push(entry);
  }

  if (rows.length === 0) throw new AppError('VALIDATION', 'No usable rows found in that CSV');
  return rows;
}

function toSourceInput(record: Record<string, unknown>): SourceConfigInput | null {
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const provider = typeof record.provider === 'string' ? record.provider.trim().toLowerCase() : '';
  const identifier = typeof record.identifier === 'string' ? record.identifier.trim() : '';
  if (!name || !identifier || !VALID_PROVIDERS.has(provider)) return null;

  const kind =
    typeof record.sourcekind === 'string' && record.sourcekind
      ? (record.sourcekind as SourceKind)
      : typeof record.sourceKind === 'string' && record.sourceKind
        ? (record.sourceKind as SourceKind)
        : providerKind(provider);

  return {
    name,
    provider: provider as SourceConfigInput['provider'],
    sourceKind: kind,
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
