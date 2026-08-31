import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex, real } from 'drizzle-orm/sqlite-core';

/**
 * The local SQLite schema.
 *
 * Conventions used throughout:
 *  - timestamps are ISO-8601 strings, so exports and diffs are readable and
 *    SQLite's lexicographic ordering matches chronological ordering;
 *  - booleans are 0/1 integers, which is SQLite's native representation;
 *  - JSON-shaped values are stored as text and parsed at the repository edge.
 */

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const candidateProfiles = sqliteTable('candidate_profiles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  fullName: text('full_name').notNull(),
  headline: text('headline'),
  email: text('email'),
  phone: text('phone'),
  location: text('location'),
  linkedinUrl: text('linkedin_url'),
  githubUrl: text('github_url'),
  portfolioUrl: text('portfolio_url'),
  summary: text('summary'),
  yearsExperience: real('years_experience'),
  hasCompletedBachelors: integer('has_completed_bachelors', { mode: 'boolean' })
    .notNull()
    .default(false),
  hasCompletedMasters: integer('has_completed_masters', { mode: 'boolean' })
    .notNull()
    .default(false),
  hasSecurityClearance: integer('has_security_clearance', { mode: 'boolean' })
    .notNull()
    .default(false),
  isUsWorkAuthorized: integer('is_us_work_authorized', { mode: 'boolean' }),
  requiresSponsorship: integer('requires_sponsorship', { mode: 'boolean' }),
  openToRelocation: integer('open_to_relocation', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now),
});

export const candidateSkills = sqliteTable(
  'candidate_skills',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id')
      .notNull()
      .references(() => candidateProfiles.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category').notNull(),
    confidence: text('confidence').notNull().default('demonstrated'),
    yearsExperience: real('years_experience'),
    source: text('source').notNull().default('resume'),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => ({
    profileIdx: index('idx_candidate_skills_profile').on(table.profileId),
    nameUnique: uniqueIndex('idx_candidate_skills_unique').on(table.profileId, table.name),
  }),
);

export const candidateExperiences = sqliteTable(
  'candidate_experiences',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id')
      .notNull()
      .references(() => candidateProfiles.id, { onDelete: 'cascade' }),
    employer: text('employer').notNull(),
    title: text('title').notNull(),
    startDate: text('start_date'),
    endDate: text('end_date'),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull().default(false),
    location: text('location'),
    highlights: text('highlights').notNull().default('[]'),
    source: text('source').notNull().default('resume'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => ({ profileIdx: index('idx_candidate_experiences_profile').on(table.profileId) }),
);

export const candidateProjects = sqliteTable(
  'candidate_projects',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id')
      .notNull()
      .references(() => candidateProfiles.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    technologies: text('technologies').notNull().default('[]'),
    url: text('url'),
    highlights: text('highlights').notNull().default('[]'),
    source: text('source').notNull().default('resume'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => ({ profileIdx: index('idx_candidate_projects_profile').on(table.profileId) }),
);

export const candidateEducation = sqliteTable(
  'candidate_education',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profileId: integer('profile_id')
      .notNull()
      .references(() => candidateProfiles.id, { onDelete: 'cascade' }),
    institution: text('institution').notNull(),
    credential: text('credential').notNull().default(''),
    field: text('field'),
    startDate: text('start_date'),
    endDate: text('end_date'),
    // Defaults to false: a credential is only claimed when explicitly verified.
    completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
    notes: text('notes'),
    source: text('source').notNull().default('resume'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => ({ profileIdx: index('idx_candidate_education_profile').on(table.profileId) }),
);

export const resumes = sqliteTable(
  'resumes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    filename: text('filename').notNull(),
    variant: text('variant').notNull(),
    path: text('path').notNull(),
    hash: text('hash').notNull(),
    label: text('label'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => ({
    variantIdx: index('idx_resumes_variant').on(table.variant),
    pathUnique: uniqueIndex('idx_resumes_path').on(table.path),
  }),
);

export const searchProfiles = sqliteTable('search_profiles', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  metroIds: text('metro_ids').notNull().default('[]'),
  includeRemoteUs: integer('include_remote_us', { mode: 'boolean' }).notNull().default(true),
  remotePreference: text('remote_preference').notNull().default('remote_preferred'),
  roleFamilies: text('role_families').notNull().default('[]'),
  minSalary: integer('min_salary'),
  preferredSalary: integer('preferred_salary'),
  ignoreUnknownSalary: integer('ignore_unknown_salary', { mode: 'boolean' })
    .notNull()
    .default(true),
  maxSeniority: text('max_seniority'),
  excludedTerms: text('excluded_terms').notNull().default('[]'),
  excludedCompanies: text('excluded_companies').notNull().default('[]'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: text('created_at').notNull().default(now),
});

/** Who is hiring, independent of where their jobs were found. */
export const employers = sqliteTable(
  'employers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    normalizedName: text('normalized_name').notNull(),
    displayName: text('display_name').notNull(),
    domain: text('domain'),
    careerPageUrl: text('career_page_url'),
    industry: text('industry'),
    notes: text('notes'),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => ({
    normalizedUnique: uniqueIndex('idx_employers_normalized').on(table.normalizedName),
    domainIdx: index('idx_employers_domain').on(table.domain),
  }),
);

/**
 * A configured source being scanned.
 *
 * `employerId` is set only for `employer_ats` sources, which belong to exactly
 * one company. An aggregate board leaves it null — its jobs carry their own
 * employers.
 */
export const sourceConfigs = sqliteTable(
  'source_configs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    provider: text('provider').notNull(),
    sourceKind: text('source_kind').notNull().default('employer_ats'),
    identifier: text('identifier').notNull(),
    employerId: integer('employer_id').references(() => employers.id, { onDelete: 'cascade' }),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    priority: integer('priority').notNull().default(70),
    scanInterval: text('scan_interval'),
    minScanIntervalMinutes: integer('min_scan_interval_minutes'),
    attributionText: text('attribution_text'),
    attributionUrl: text('attribution_url'),
    markets: text('markets').notNull().default('[]'),
    config: text('config').notNull().default('{}'),
    requiresApiKey: integer('requires_api_key', { mode: 'boolean' }).notNull().default(false),
    notes: text('notes'),
    lastScanAt: text('last_scan_at'),
    lastSuccessAt: text('last_success_at'),
    lastError: text('last_error'),
    lastJobCount: integer('last_job_count'),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => ({
    sourceUnique: uniqueIndex('idx_source_configs_source').on(table.provider, table.identifier),
    enabledIdx: index('idx_source_configs_enabled').on(table.enabled),
    kindIdx: index('idx_source_configs_kind').on(table.sourceKind),
    employerIdx: index('idx_source_configs_employer').on(table.employerId),
  }),
);

export const jobs = sqliteTable(
  'jobs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    employerId: integer('employer_id')
      .notNull()
      .references(() => employers.id, { onDelete: 'cascade' }),
    employerName: text('employer_name').notNull(),
    employerDomain: text('employer_domain'),
    title: text('title').notNull(),
    normalizedTitle: text('normalized_title').notNull(),
    descriptionHtml: text('description_html'),
    descriptionText: text('description_text').notNull().default(''),
    locationRaw: text('location_raw'),
    locations: text('locations').notNull().default('[]'),
    metroIds: text('metro_ids').notNull().default('[]'),
    remoteType: text('remote_type').notNull().default('unknown'),
    employmentType: text('employment_type').notNull().default('unknown'),
    department: text('department'),
    team: text('team'),
    salaryMin: integer('salary_min'),
    salaryMax: integer('salary_max'),
    salaryCurrency: text('salary_currency'),
    salaryPeriod: text('salary_period'),
    salaryAnnualMin: integer('salary_annual_min'),
    salaryAnnualMax: integer('salary_annual_max'),
    salaryRaw: text('salary_raw'),
    salarySource: text('salary_source'),
    postedAt: text('posted_at'),
    firstSeenAt: text('first_seen_at').notNull().default(now),
    lastSeenAt: text('last_seen_at').notNull().default(now),
    applyUrl: text('apply_url').notNull(),
    sourceUrl: text('source_url').notNull(),
    contentHash: text('content_hash').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    rawPayload: text('raw_payload'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    closedAt: text('closed_at'),
    isHidden: integer('is_hidden', { mode: 'boolean' }).notNull().default(false),
    /** Which source currently supplies the canonical data for this job. */
    canonicalSourceId: integer('canonical_source_id'),
    /** Cached priority of that source, so promotion is a single comparison. */
    canonicalPriority: integer('canonical_priority').notNull().default(70),
    /** The source that found this job first, retained even after promotion. */
    discoveredViaSourceId: integer('discovered_via_source_id'),
    opportunityClass: text('opportunity_class').notNull().default('employment'),
    tags: text('tags').notNull().default('[]'),
    /** When this job was last shown in the daily digest. Null means never. */
    digestedAt: text('digested_at'),
    /** Prior near-identical postings from the same employer. */
    repostCount: integer('repost_count').notNull().default(0),
    /** First sighting of the earliest matching posting, which may predate this row. */
    originalFirstSeenAt: text('original_first_seen_at'),
  },
  (table) => ({
    sourceUnique: uniqueIndex('idx_jobs_source').on(table.provider, table.externalId),
    employerIdx: index('idx_jobs_employer').on(table.employerId),
    canonicalSourceIdx: index('idx_jobs_canonical_source').on(table.canonicalSourceId),
    opportunityIdx: index('idx_jobs_opportunity_class').on(table.opportunityClass),
    dedupeIdx: index('idx_jobs_dedupe').on(table.dedupeKey),
    digestedIdx: index('idx_jobs_digested').on(table.digestedAt),
    repostIdx: index('idx_jobs_repost').on(table.repostCount),
    contentIdx: index('idx_jobs_content_hash').on(table.contentHash),
    activeIdx: index('idx_jobs_active').on(table.isActive),
    postedIdx: index('idx_jobs_posted').on(table.postedAt),
    firstSeenIdx: index('idx_jobs_first_seen').on(table.firstSeenAt),
    // Supports the default Discover query: active jobs, newest first.
    activeSeenIdx: index('idx_jobs_active_first_seen').on(table.isActive, table.firstSeenAt),
    salaryIdx: index('idx_jobs_salary').on(table.salaryAnnualMax),
    remoteIdx: index('idx_jobs_remote').on(table.remoteType),
  }),
);

/**
 * Additional source records that resolved to the same canonical job. Keeps the
 * provenance of a de-duplicated posting without showing it twice.
 */
/**
 * Every source that has reported a given job, including the canonical one.
 *
 * Holding all occurrences — not just duplicates — is what makes per-source
 * analytics possible: how many jobs a board contributed, how many were unique
 * to it, and how many it lost to a higher-priority employer posting.
 */
export const jobSourceOccurrences = sqliteTable(
  'job_source_occurrences',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: integer('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    sourceConfigId: integer('source_config_id').references(() => sourceConfigs.id, {
      onDelete: 'cascade',
    }),
    employerNameAtSource: text('employer_name_at_source').notNull().default(''),
    sourceUrl: text('source_url').notNull(),
    applyUrl: text('apply_url').notNull(),
    priority: integer('priority').notNull().default(70),
    isCanonical: integer('is_canonical', { mode: 'boolean' }).notNull().default(false),
    titleAtSource: text('title_at_source'),
    firstSeenAt: text('first_seen_at').notNull().default(now),
    lastSeenAt: text('last_seen_at').notNull().default(now),
  },
  (table) => ({
    jobIdx: index('idx_job_sources_job').on(table.jobId),
    sourceUnique: uniqueIndex('idx_job_sources_source').on(table.provider, table.externalId),
    configIdx: index('idx_job_source_occurrences_config').on(table.sourceConfigId),
    canonicalIdx: index('idx_job_source_occurrences_canonical').on(table.isCanonical),
  }),
);

export const jobMatches = sqliteTable(
  'job_matches',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: integer('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    score: integer('score').notNull(),
    baseScore: integer('base_score').notNull(),
    tier: text('tier').notNull(),
    dimensions: text('dimensions').notNull().default('[]'),
    penalties: text('penalties').notNull().default('[]'),
    explanation: text('explanation').notNull().default('{}'),
    matchedSkills: text('matched_skills').notNull().default('[]'),
    missingSkills: text('missing_skills').notNull().default('[]'),
    recommendedResumeVariant: text('recommended_resume_variant').notNull(),
    analysis: text('analysis').notNull().default('{}'),
    primaryRoleFamily: text('primary_role_family').notNull().default('other'),
    seniority: text('seniority').notNull().default('unknown'),
    degreeRequirement: text('degree_requirement').notNull().default('none'),
    clearance: text('clearance').notNull().default('none'),
    riskCount: integer('risk_count').notNull().default(0),
    scoredAt: text('scored_at').notNull().default(now),
  },
  (table) => ({
    jobUnique: uniqueIndex('idx_job_matches_job').on(table.jobId),
    scoreIdx: index('idx_job_matches_score').on(table.score),
    tierIdx: index('idx_job_matches_tier').on(table.tier),
    familyIdx: index('idx_job_matches_family').on(table.primaryRoleFamily),
  }),
);

export const applications = sqliteTable(
  'applications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: integer('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('discovered'),
    appliedAt: text('applied_at'),
    resumeId: integer('resume_id').references(() => resumes.id, { onDelete: 'set null' }),
    resumeVariant: text('resume_variant'),
    notes: text('notes'),
    outcome: text('outcome'),
    lastStatusChangeAt: text('last_status_change_at').notNull().default(now),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => ({
    jobUnique: uniqueIndex('idx_applications_job').on(table.jobId),
    statusIdx: index('idx_applications_status').on(table.status),
    appliedIdx: index('idx_applications_applied').on(table.appliedAt),
  }),
);

/** Every status transition, so funnel analytics reflect real history. */
export const applicationEvents = sqliteTable(
  'application_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    applicationId: integer('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    fromStatus: text('from_status'),
    toStatus: text('to_status').notNull(),
    note: text('note'),
    occurredAt: text('occurred_at').notNull().default(now),
  },
  (table) => ({
    applicationIdx: index('idx_application_events_application').on(table.applicationId),
  }),
);

export const savedAnswers = sqliteTable(
  'saved_answers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    questionKey: text('question_key').notNull(),
    questionText: text('question_text').notNull(),
    answer: text('answer').notNull(),
    allowsCustomization: integer('allows_customization', { mode: 'boolean' })
      .notNull()
      .default(true),
    category: text('category'),
    isSensitive: integer('is_sensitive', { mode: 'boolean' }).notNull().default(false),
    lastUsedAt: text('last_used_at'),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => ({ keyUnique: uniqueIndex('idx_saved_answers_key').on(table.questionKey) }),
);

export const jobFeedback = sqliteTable(
  'job_feedback',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    jobId: integer('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    sentiment: text('sentiment'),
    skipReason: text('skip_reason'),
    scoreAdjustment: integer('score_adjustment').notNull().default(0),
    notes: text('notes'),
    createdAt: text('created_at').notNull().default(now),
    updatedAt: text('updated_at').notNull().default(now),
  },
  (table) => ({ jobUnique: uniqueIndex('idx_job_feedback_job').on(table.jobId) }),
);

export const scanRuns = sqliteTable(
  'scan_runs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    startedAt: text('started_at').notNull().default(now),
    finishedAt: text('finished_at'),
    status: text('status').notNull().default('running'),
    sourcesTotal: integer('sources_total').notNull().default(0),
    sourcesSucceeded: integer('sources_succeeded').notNull().default(0),
    sourcesFailed: integer('sources_failed').notNull().default(0),
    jobsFetched: integer('jobs_fetched').notNull().default(0),
    jobsAdded: integer('jobs_added').notNull().default(0),
    jobsUpdated: integer('jobs_updated').notNull().default(0),
    jobsClosed: integer('jobs_closed').notNull().default(0),
    jobsPromoted: integer('jobs_promoted').notNull().default(0),
    durationMs: integer('duration_ms'),
    results: text('results').notNull().default('[]'),
  },
  (table) => ({ startedIdx: index('idx_scan_runs_started').on(table.startedAt) }),
);

export const appLogs = sqliteTable(
  'app_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    level: text('level').notNull(),
    scope: text('scope').notNull(),
    message: text('message').notNull(),
    context: text('context'),
    createdAt: text('created_at').notNull().default(now),
  },
  (table) => ({
    createdIdx: index('idx_app_logs_created').on(table.createdAt),
    levelIdx: index('idx_app_logs_level').on(table.level),
  }),
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull().default(now),
});
