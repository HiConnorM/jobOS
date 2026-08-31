import { z } from 'zod';
import type { IpcChannel } from './ipc.js';
import { APPLICATION_STATUS_ORDER } from './types/application.js';
import { RESUME_VARIANTS } from './types/candidate.js';

/**
 * Runtime validation for everything crossing the IPC boundary.
 *
 * The renderer is our own code, but it is also the process that loads remote
 * job-description HTML. Treating its messages as untrusted input is the whole
 * reason `contextIsolation` exists, so main validates every payload before
 * acting on it rather than trusting the TypeScript types alone.
 */

const statusEnum = z.enum(APPLICATION_STATUS_ORDER as unknown as [string, ...string[]]);
const variantEnum = z.enum(RESUME_VARIANTS as unknown as [string, ...string[]]);
const id = z.number().int().positive();
const nullableId = z.number().int().positive().nullable();

/** Only http(s) may be handed to the OS browser. Blocks file:, javascript:, etc. */
export const externalUrlSchema = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//i.test(u), { message: 'Only http(s) URLs may be opened' });

const factSource = z.enum(['resume', 'manual', 'derived']);

const skillSchema = z.object({
  id: id.optional(),
  name: z.string().min(1).max(120),
  category: z.enum([
    'language',
    'backend',
    'frontend',
    'database',
    'infrastructure',
    'cloud',
    'ai',
    'practice',
    'domain',
    'tool',
  ]),
  confidence: z.enum(['demonstrated', 'familiar', 'exposure']),
  yearsExperience: z.number().min(0).max(60).nullable(),
  source: factSource,
});

const experienceSchema = z.object({
  id: id.optional(),
  employer: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  startDate: z.string().max(40).nullable(),
  endDate: z.string().max(40).nullable(),
  isCurrent: z.boolean(),
  location: z.string().max(200).nullable(),
  highlights: z.array(z.string().max(2000)).max(50),
  source: factSource,
  sortOrder: z.number().int(),
});

const projectSchema = z.object({
  id: id.optional(),
  name: z.string().min(1).max(200),
  description: z.string().max(4000),
  technologies: z.array(z.string().max(80)).max(80),
  url: z.string().max(500).nullable(),
  highlights: z.array(z.string().max(2000)).max(50),
  source: factSource,
  sortOrder: z.number().int(),
});

const educationSchema = z.object({
  id: id.optional(),
  institution: z.string().min(1).max(200),
  credential: z.string().max(200),
  field: z.string().max(200).nullable(),
  startDate: z.string().max(40).nullable(),
  endDate: z.string().max(40).nullable(),
  completed: z.boolean(),
  notes: z.string().max(2000).nullable(),
  source: factSource,
  sortOrder: z.number().int(),
});

const jobFilterSchema = z
  .object({
    minScore: z.number().min(0).max(100).optional(),
    maxScore: z.number().min(0).max(100).optional(),
    tiers: z
      .array(z.enum(['excellent', 'strong', 'possible', 'deprioritized']))
      .max(4)
      .optional(),
    remoteTypes: z
      .array(z.enum(['remote', 'hybrid', 'onsite', 'unknown']))
      .max(4)
      .optional(),
    metroIds: z.array(z.string().max(60)).max(80).optional(),
    roleFamilies: z.array(z.string().max(60)).max(40).optional(),
    minSalary: z.number().min(0).max(10_000_000).optional(),
    postedWithinDays: z.number().int().min(0).max(3650).optional(),
    discoveredWithinDays: z.number().int().min(0).max(3650).optional(),
    excludeDegreeRequired: z.boolean().optional(),
    excludeClearanceRequired: z.boolean().optional(),
    statuses: z.array(z.string().max(40)).max(20).optional(),
    employerIds: z.array(id).max(500).optional(),
    sourceConfigIds: z.array(id).max(500).optional(),
    opportunityClasses: z.array(z.string().max(40)).max(5).optional(),
    search: z.string().max(200).optional(),
    includeInactive: z.boolean().optional(),
    hiddenOnly: z.boolean().optional(),
    includeHidden: z.boolean().optional(),
  })
  .strict();

const sourceInputSchema = z.object({
  id: id.optional(),
  name: z.string().min(1).max(200),
  provider: z.string().min(1).max(40),
  sourceKind: z.enum([
    'employer_ats',
    'aggregate_api',
    'rss',
    'json_feed',
    'jsonld_page',
    'discovery',
    'manual_import',
  ]),
  identifier: z.string().min(1).max(1000),
  employerId: nullableId.optional(),
  employerName: z.string().max(200).nullable().optional(),
  priority: z.number().int().min(0).max(100).optional(),
  scanInterval: z.string().max(40).nullable().optional(),
  minScanIntervalMinutes: z.number().int().min(0).max(100_000).nullable().optional(),
  attribution: z
    .object({ text: z.string().max(200), url: externalUrlSchema })
    .nullable()
    .optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  requiresApiKey: z.boolean().optional(),
  markets: z.array(z.string().max(60)).max(80).optional(),
  industry: z.string().max(120).nullable().optional(),
  careerPageUrl: z.string().max(500).nullable().optional(),
  enabled: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

const scoreWeightsSchema = z
  .object({
    roleTitle: z.number().min(0).max(100),
    requiredSkills: z.number().min(0).max(100),
    preferredSkills: z.number().min(0).max(100),
    experience: z.number().min(0).max(100),
    backendArchitecture: z.number().min(0).max(100),
    aiAutomation: z.number().min(0).max(100),
    location: z.number().min(0).max(100),
    compensation: z.number().min(0).max(100),
    recency: z.number().min(0).max(100),
    industryContext: z.number().min(0).max(100),
  })
  .strict();

const metroSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(120),
  stateCode: z.string().max(4),
  suburbs: z.array(z.string().max(80)).max(200),
});

const settingsPatchSchema = z
  .object({
    scanInterval: z
      .enum(['manual', 'hourly', 'every_3_hours', 'every_6_hours', 'daily'])
      .optional(),
    scanOnStartup: z.boolean().optional(),
    requestsPerMinute: z.number().int().min(1).max(600).optional(),
    scoreWeights: scoreWeightsSchema.optional(),
    theme: z.enum(['dark', 'light', 'system']).optional(),
    minSalary: z.number().min(0).max(10_000_000).nullable().optional(),
    preferredSalary: z.number().min(0).max(10_000_000).nullable().optional(),
    ignoreUnknownSalary: z.boolean().optional(),
    metroAreas: z.array(metroSchema).max(200).optional(),
    aiProvider: z.enum(['none', 'ollama']).optional(),
    aiBaseUrl: z.string().max(300).optional(),
    aiModel: z.string().max(120).optional(),
    onboardingComplete: z.boolean().optional(),
    dataDirectory: z.string().max(1000).nullable().optional(),
  })
  .strict();

const voidSchema = z.union([z.void(), z.undefined(), z.null()]).transform(() => undefined);

/** Params schema per channel. Every channel in the contract must appear here. */
export const IPC_PARAM_SCHEMAS = {
  'settings:get': voidSchema,
  'settings:update': settingsPatchSchema,

  'onboarding:status': voidSchema,
  'onboarding:complete': voidSchema,
  'onboarding:loadStarterRegistry': voidSchema,

  'resume:pickFile': voidSchema,
  'resume:import': z.object({
    path: z.string().min(1).max(4000),
    variant: variantEnum,
    label: z.string().max(120).optional(),
  }),
  'resume:list': voidSchema,
  'resume:setActive': z.object({ id }),
  'resume:delete': z.object({ id }),
  'resume:reveal': z.object({ id }),

  'candidate:get': voidSchema,
  'candidate:updateProfile': z.record(z.string(), z.unknown()),
  'candidate:saveSkills': z.object({ skills: z.array(skillSchema).max(400) }),
  'candidate:saveExperiences': z.object({ experiences: z.array(experienceSchema).max(100) }),
  'candidate:saveProjects': z.object({ projects: z.array(projectSchema).max(100) }),
  'candidate:saveEducation': z.object({ education: z.array(educationSchema).max(50) }),

  'searchProfiles:list': voidSchema,
  'searchProfiles:save': z.object({
    id: id.optional(),
    name: z.string().min(1).max(120),
    enabled: z.boolean().optional(),
    metroIds: z.array(z.string().max(60)).max(200).optional(),
    includeRemoteUs: z.boolean().optional(),
    remotePreference: z
      .enum(['remote_only', 'remote_preferred', 'any', 'onsite_preferred'])
      .optional(),
    roleFamilies: z.array(z.string().max(60)).max(60).optional(),
    minSalary: z.number().min(0).max(10_000_000).nullable().optional(),
    preferredSalary: z.number().min(0).max(10_000_000).nullable().optional(),
    ignoreUnknownSalary: z.boolean().optional(),
    maxSeniority: z.string().max(30).nullable().optional(),
    excludedTerms: z.array(z.string().max(80)).max(200).optional(),
    excludedCompanies: z.array(z.string().max(200)).max(500).optional(),
    sortOrder: z.number().int().optional(),
  }),
  'searchProfiles:delete': z.object({ id }),

  'sources:save': sourceInputSchema,
  'sources:import': z.object({
    entries: z.array(sourceInputSchema.omit({ id: true })).max(5000),
  }),

  'jobs:query': z.object({
    filter: jobFilterSchema,
    sort: z.enum(['fit', 'newest', 'salary', 'lowest_risk', 'company']),
    limit: z.number().int().min(1).max(500),
    offset: z.number().int().min(0).max(1_000_000),
  }),
  'jobs:facets': z.object({ filter: jobFilterSchema }),
  'jobs:get': z.object({ id }),
  'jobs:rescoreAll': voidSchema,
  'jobs:setFeedback': z.object({
    jobId: id,
    sentiment: z.enum(['like', 'dislike']).nullable().optional(),
    skipReason: z.string().max(500).nullable().optional(),
    scoreAdjustment: z.number().min(-50).max(50).optional(),
    notes: z.string().max(4000).nullable().optional(),
  }),
  'jobs:openExternal': z.object({ url: externalUrlSchema }),

  'applications:setStatus': z.object({
    jobId: id,
    status: statusEnum,
    note: z.string().max(4000).optional(),
    resumeId: nullableId.optional(),
    appliedAt: z.string().max(40).nullable().optional(),
    outcome: z.string().max(1000).nullable().optional(),
  }),
  'applications:list': z.object({
    statuses: z.array(statusEnum).max(20).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    offset: z.number().int().min(0).optional(),
  }),
  'applications:addNote': z.object({ jobId: id, note: z.string().min(1).max(4000) }),

  'scan:run': z.union([z.object({ sourceIds: z.array(id).max(2000).optional() }), voidSchema]),
  'scan:cancel': voidSchema,
  'scan:status': voidSchema,
  'scan:history': z.object({ limit: z.number().int().min(1).max(200).optional() }),

  'sources:list': voidSchema,
  'sources:delete': z.object({ id }),
  'sources:setEnabled': z.object({ id, enabled: z.boolean() }),
  'sources:test': z.object({
    provider: z.string().min(1).max(40),
    identifier: z.string().min(1).max(1000),
  }),
  'sources:scanOne': z.object({ id }),
  'sources:importFile': voidSchema,
  'sources:export': voidSchema,
  'sources:providers': voidSchema,
  'sources:parseUrl': z.object({ url: z.string().min(1).max(2000) }),
  'sources:openDiscovery': z.object({
    id: z.string().min(1).max(40),
    query: z.string().max(200).optional(),
  }),
  'sources:resolveUrl': z.object({ url: externalUrlSchema }),
  'sources:importJobUrl': z.object({
    url: externalUrlSchema,
    sourceProvider: z.string().max(40).optional(),
  }),
  // A structured import payload can be large; 4MB is generous but bounded.
  'sources:importStructured': z.object({ payload: z.string().min(2).max(4_000_000) }),
  'employers:list': voidSchema,
  'analytics:sources': voidSchema,

  'dashboard:summary': voidSchema,

  'analytics:overview': voidSchema,
  'analytics:missingSkills': z.object({
    minScore: z.number().min(0).max(100).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  'analytics:metros': z.object({ minScore: z.number().min(0).max(100).optional() }),

  'savedAnswers:list': voidSchema,
  'savedAnswers:save': z.object({
    id: id.optional(),
    questionText: z.string().min(1).max(1000),
    answer: z.string().max(8000),
    allowsCustomization: z.boolean().optional(),
    category: z.string().max(80).nullable().optional(),
    isSensitive: z.boolean().optional(),
  }),
  'savedAnswers:delete': z.object({ id }),
  'savedAnswers:prepare': z.object({ jobId: id }),

  'diagnostics:info': voidSchema,
  'diagnostics:logs': z.object({
    level: z.enum(['debug', 'info', 'warn', 'error']).optional(),
    limit: z.number().int().min(1).max(2000).optional(),
    scope: z.string().max(120).optional(),
  }),
  'diagnostics:clearLogs': voidSchema,

  'export:database': voidSchema,
  'export:jobsCsv': voidSchema,
  'export:applicationsCsv': voidSchema,
  'export:json': voidSchema,

  'ai:status': voidSchema,

  'digest:today': z.union([
    z.object({ limit: z.number().int().min(1).max(100).optional() }),
    voidSchema,
  ]),
  'digest:markSeen': z.object({ jobIds: z.array(z.number().int().positive()).max(500) }),
  'tailor:preview': z.object({ jobId: z.number().int().positive() }),
  'tailor:export': z.object({ jobId: z.number().int().positive() }),

  'credentials:status': voidSchema,
  // Null clears the stored credential. The key is bounded so a malformed
  // renderer payload cannot write an unbounded blob to disk.
  'credentials:setUsaJobs': z
    .object({
      apiKey: z.string().min(1).max(512),
      email: z.string().email().max(320),
    })
    .nullable(),
} as const satisfies Record<IpcChannel, z.ZodTypeAny>;

export type IpcParamSchemas = typeof IPC_PARAM_SCHEMAS;
