import type { SourceConfigInput } from '@jobos/shared';
import { SOURCE_PRIORITY } from '@jobos/shared';
import { WWR_ATTRIBUTION, WWR_FEEDS } from './adapters/weworkremotely.js';
import { REMOTIVE_ATTRIBUTION, REMOTIVE_MIN_INTERVAL_MINUTES } from './adapters/remotive.js';
import { JOBICY_ATTRIBUTION } from './adapters/jobicy.js';
import { USAJOBS_ATTRIBUTION } from './adapters/usajobs.js';
import { DISCOVERY_SOURCES } from './adapters/discovery.js';

/**
 * The starter company registry, loaded on first run.
 *
 * Every entry here was verified against the live public API before shipping —
 * a registry full of dead slugs makes the first scan look broken and teaches
 * the user to distrust the app. Providers whose public APIs no longer return
 * data (SmartRecruiters, Workable) have working adapters but no seed entries;
 * see docs/JOB_SOURCES.md.
 *
 * This is a starting point, not a curated ideal. The Companies screen exists so
 * the user can add their own targets and disable anything irrelevant.
 */
type EmployerBoardSeed = Omit<SourceConfigInput, 'sourceKind'>;

/**
 * Employer boards. Every entry is by definition an `employer_ats` source, so
 * the kind is applied once below rather than repeated on all 102 rows.
 */
const EMPLOYER_BOARDS: EmployerBoardSeed[] = [
  // ---- Ashby -----------------------------------------------------------
  { name: 'OpenAI', provider: 'ashby', identifier: 'openai', industry: 'AI', markets: ['Remote'] },
  {
    name: 'Harvey',
    provider: 'ashby',
    identifier: 'harvey',
    industry: 'AI / Legal',
    markets: ['Remote'],
  },
  {
    name: 'ElevenLabs',
    provider: 'ashby',
    identifier: 'elevenlabs',
    industry: 'AI',
    markets: ['Remote'],
  },
  { name: 'Sierra', provider: 'ashby', identifier: 'sierra', industry: 'AI', markets: ['Remote'] },
  { name: 'Cohere', provider: 'ashby', identifier: 'cohere', industry: 'AI', markets: ['Remote'] },
  { name: 'Ramp', provider: 'ashby', identifier: 'ramp', industry: 'Fintech', markets: ['Remote'] },
  {
    name: 'Decagon',
    provider: 'ashby',
    identifier: 'decagon',
    industry: 'AI',
    markets: ['Remote'],
  },
  {
    name: 'Notion',
    provider: 'ashby',
    identifier: 'notion',
    industry: 'Productivity',
    markets: ['Remote'],
  },
  {
    name: 'Zip',
    provider: 'ashby',
    identifier: 'zip',
    industry: 'Procurement',
    markets: ['Remote'],
  },
  {
    name: 'Cursor (Anysphere)',
    provider: 'ashby',
    identifier: 'cursor',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Vanta',
    provider: 'ashby',
    identifier: 'vanta',
    industry: 'Security compliance',
    markets: ['Remote'],
  },
  {
    name: 'Plaid',
    provider: 'ashby',
    identifier: 'plaid',
    industry: 'Fintech',
    markets: ['Remote'],
  },
  {
    name: 'Baseten',
    provider: 'ashby',
    identifier: 'baseten',
    industry: 'AI infrastructure',
    markets: ['Remote'],
  },
  {
    name: 'Replit',
    provider: 'ashby',
    identifier: 'replit',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Fireworks AI',
    provider: 'ashby',
    identifier: 'fireworks',
    industry: 'AI infrastructure',
    markets: ['Remote'],
  },
  {
    name: 'Supabase',
    provider: 'ashby',
    identifier: 'supabase',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Temporal',
    provider: 'ashby',
    identifier: 'temporal',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  { name: 'Writer', provider: 'ashby', identifier: 'writer', industry: 'AI', markets: ['Remote'] },
  { name: 'Attio', provider: 'ashby', identifier: 'attio', industry: 'CRM', markets: ['Remote'] },
  {
    name: 'Abridge',
    provider: 'ashby',
    identifier: 'abridge',
    industry: 'AI / Healthcare',
    markets: ['Remote'],
  },
  {
    name: 'Amplitude',
    provider: 'ashby',
    identifier: 'amplitude',
    industry: 'Analytics',
    markets: ['Remote'],
  },
  {
    name: 'Sardine',
    provider: 'ashby',
    identifier: 'sardine',
    industry: 'Fintech',
    markets: ['Remote'],
  },
  {
    name: 'Watershed',
    provider: 'ashby',
    identifier: 'watershed',
    industry: 'Climate',
    markets: ['Remote'],
  },
  {
    name: 'Modal',
    provider: 'ashby',
    identifier: 'modal',
    industry: 'AI infrastructure',
    markets: ['Remote'],
  },
  {
    name: 'Linear',
    provider: 'ashby',
    identifier: 'linear',
    industry: 'Productivity',
    markets: ['Remote'],
  },
  { name: 'Hex', provider: 'ashby', identifier: 'hex', industry: 'Data', markets: ['Remote'] },
  {
    name: 'WorkOS',
    provider: 'ashby',
    identifier: 'workos',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Coder',
    provider: 'ashby',
    identifier: 'coder',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Middesk',
    provider: 'ashby',
    identifier: 'middesk',
    industry: 'Fintech',
    markets: ['Remote'],
  },
  {
    name: 'Warp',
    provider: 'ashby',
    identifier: 'warp',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'PostHog',
    provider: 'ashby',
    identifier: 'posthog',
    industry: 'Analytics',
    markets: ['Remote'],
  },
  {
    name: 'Resend',
    provider: 'ashby',
    identifier: 'resend',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Airbyte',
    provider: 'ashby',
    identifier: 'airbyte',
    industry: 'Data',
    markets: ['Remote'],
  },
  {
    name: 'Browserbase',
    provider: 'ashby',
    identifier: 'browserbase',
    industry: 'AI infrastructure',
    markets: ['Remote'],
  },
  {
    name: 'Railway',
    provider: 'ashby',
    identifier: 'railway',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'OpenEvidence',
    provider: 'ashby',
    identifier: 'openevidence',
    industry: 'AI / Healthcare',
    markets: ['Remote'],
  },
  {
    name: 'Unify',
    provider: 'ashby',
    identifier: 'unify',
    industry: 'GTM software',
    markets: ['Remote'],
  },
  {
    name: 'Prefect',
    provider: 'ashby',
    identifier: 'prefect',
    industry: 'Data',
    markets: ['Remote'],
  },
  { name: 'Arcade', provider: 'ashby', identifier: 'arcade', industry: 'AI', markets: ['Remote'] },
  {
    name: 'Neon',
    provider: 'ashby',
    identifier: 'neon',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'Stytch',
    provider: 'ashby',
    identifier: 'stytch',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  { name: 'Runway', provider: 'ashby', identifier: 'runway', industry: 'AI', markets: ['Remote'] },
  {
    name: 'Materialize',
    provider: 'ashby',
    identifier: 'materialize',
    industry: 'Databases',
    markets: ['Remote'],
  },
  { name: 'Unit', provider: 'ashby', identifier: 'unit', industry: 'Fintech', markets: ['Remote'] },
  {
    name: 'Knock',
    provider: 'ashby',
    identifier: 'knock',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Hightouch',
    provider: 'ashby',
    identifier: 'hightouch',
    industry: 'Data',
    markets: ['Remote'],
  },

  // ---- Greenhouse ------------------------------------------------------
  {
    name: 'Databricks',
    provider: 'greenhouse',
    identifier: 'databricks',
    industry: 'Data / AI',
    markets: ['Remote'],
  },
  {
    name: 'Stripe',
    provider: 'greenhouse',
    identifier: 'stripe',
    industry: 'Fintech',
    markets: ['Remote'],
  },
  {
    name: 'Datadog',
    provider: 'greenhouse',
    identifier: 'datadog',
    industry: 'Observability',
    markets: ['Remote'],
  },
  {
    name: 'MongoDB',
    provider: 'greenhouse',
    identifier: 'mongodb',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'Zscaler',
    provider: 'greenhouse',
    identifier: 'zscaler',
    industry: 'Security',
    markets: ['Remote'],
  },
  {
    name: 'Okta',
    provider: 'greenhouse',
    identifier: 'okta',
    industry: 'Identity',
    markets: ['Remote'],
  },
  {
    name: 'Elastic',
    provider: 'greenhouse',
    identifier: 'elastic',
    industry: 'Search / Data',
    markets: ['Remote'],
  },
  {
    name: 'Cloudflare',
    provider: 'greenhouse',
    identifier: 'cloudflare',
    industry: 'Infrastructure',
    markets: ['Remote'],
  },
  {
    name: 'GitLab',
    provider: 'greenhouse',
    identifier: 'gitlab',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Pinterest',
    provider: 'greenhouse',
    identifier: 'pinterest',
    industry: 'Consumer',
    markets: ['Remote'],
  },
  {
    name: 'ClickHouse',
    provider: 'greenhouse',
    identifier: 'clickhouse',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'Airbnb',
    provider: 'greenhouse',
    identifier: 'airbnb',
    industry: 'Consumer',
    markets: ['Remote'],
  },
  {
    name: 'Reddit',
    provider: 'greenhouse',
    identifier: 'reddit',
    industry: 'Consumer',
    markets: ['Remote'],
  },
  {
    name: 'Netskope',
    provider: 'greenhouse',
    identifier: 'netskope',
    industry: 'Security',
    markets: ['Remote'],
  },
  {
    name: 'Robinhood',
    provider: 'greenhouse',
    identifier: 'robinhood',
    industry: 'Fintech',
    markets: ['Remote'],
  },
  {
    name: 'Asana',
    provider: 'greenhouse',
    identifier: 'asana',
    industry: 'Productivity',
    markets: ['Remote'],
  },
  {
    name: 'Vercel',
    provider: 'greenhouse',
    identifier: 'vercel',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Duolingo',
    provider: 'greenhouse',
    identifier: 'duolingo',
    industry: 'Education',
    markets: ['Pittsburgh', 'Remote'],
  },
  {
    name: 'JetBrains',
    provider: 'greenhouse',
    identifier: 'jetbrains',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Tailscale',
    provider: 'greenhouse',
    identifier: 'tailscale',
    industry: 'Networking',
    markets: ['Remote'],
  },
  {
    name: 'Neo4j',
    provider: 'greenhouse',
    identifier: 'neo4j',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'Fastly',
    provider: 'greenhouse',
    identifier: 'fastly',
    industry: 'Infrastructure',
    markets: ['Remote'],
  },
  {
    name: 'Tanium',
    provider: 'greenhouse',
    identifier: 'tanium',
    industry: 'Security',
    markets: ['Remote'],
  },
  {
    name: 'JFrog',
    provider: 'greenhouse',
    identifier: 'jfrog',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'SingleStore',
    provider: 'greenhouse',
    identifier: 'singlestore',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'Bitwarden',
    provider: 'greenhouse',
    identifier: 'bitwarden',
    industry: 'Security',
    markets: ['Remote'],
  },
  {
    name: 'Cockroach Labs',
    provider: 'greenhouse',
    identifier: 'cockroachlabs',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'Khan Academy',
    provider: 'greenhouse',
    identifier: 'khanacademy',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'Coursera',
    provider: 'greenhouse',
    identifier: 'coursera',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'Starburst',
    provider: 'greenhouse',
    identifier: 'starburst',
    industry: 'Data',
    markets: ['Remote'],
  },
  {
    name: 'Yubico',
    provider: 'greenhouse',
    identifier: 'yubico',
    industry: 'Security',
    markets: ['Remote'],
  },
  {
    name: 'Newsela',
    provider: 'greenhouse',
    identifier: 'newsela',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'Dashlane',
    provider: 'greenhouse',
    identifier: 'dashlane',
    industry: 'Security',
    markets: ['Remote'],
  },
  {
    name: 'Udemy',
    provider: 'greenhouse',
    identifier: 'udemy',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'YugabyteDB',
    provider: 'greenhouse',
    identifier: 'yugabyte',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'PlanetScale',
    provider: 'greenhouse',
    identifier: 'planetscale',
    industry: 'Databases',
    markets: ['Remote'],
  },
  {
    name: 'Buildkite',
    provider: 'greenhouse',
    identifier: 'buildkite',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Veracode',
    provider: 'greenhouse',
    identifier: 'veracode',
    industry: 'Security',
    markets: ['Remote'],
  },
  {
    name: 'Clever',
    provider: 'greenhouse',
    identifier: 'clever',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'Imply',
    provider: 'greenhouse',
    identifier: 'imply',
    industry: 'Data',
    markets: ['Remote'],
  },
  {
    name: 'Degreed',
    provider: 'greenhouse',
    identifier: 'degreed',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'CircleCI',
    provider: 'greenhouse',
    identifier: 'circleci',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Gradle',
    provider: 'greenhouse',
    identifier: 'gradle',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: '2U',
    provider: 'greenhouse',
    identifier: '2u',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'Guild',
    provider: 'greenhouse',
    identifier: 'guild',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'Dremio',
    provider: 'greenhouse',
    identifier: 'dremio',
    industry: 'Data',
    markets: ['Remote'],
  },
  {
    name: 'Seesaw',
    provider: 'greenhouse',
    identifier: 'seesaw',
    industry: 'Education',
    markets: ['Remote'],
  },
  {
    name: 'Netlify',
    provider: 'greenhouse',
    identifier: 'netlify',
    industry: 'Developer tools',
    markets: ['Remote'],
  },
  {
    name: 'Orca Security',
    provider: 'greenhouse',
    identifier: 'orca',
    industry: 'Security',
    markets: ['Remote'],
  },

  // ---- Lever -----------------------------------------------------------
  {
    name: 'Veeva Systems',
    provider: 'lever',
    identifier: 'veeva',
    industry: 'Life sciences software',
    markets: ['Remote'],
  },
  {
    name: 'Spotify',
    provider: 'lever',
    identifier: 'spotify',
    industry: 'Consumer',
    markets: ['Remote'],
  },
  {
    name: 'Waabi',
    provider: 'lever',
    identifier: 'waabi',
    industry: 'Autonomous vehicles',
    markets: ['Remote'],
  },
  { name: 'Ro', provider: 'lever', identifier: 'ro', industry: 'Healthcare', markets: ['Remote'] },
  {
    name: 'Wealthfront',
    provider: 'lever',
    identifier: 'wealthfront',
    industry: 'Fintech',
    markets: ['Remote'],
  },
  {
    name: 'Synthego',
    provider: 'lever',
    identifier: 'synthego',
    industry: 'Biotech',
    markets: ['Remote'],
  },

  // ---- Recruitee -------------------------------------------------------
  {
    name: 'Channable',
    provider: 'recruitee',
    identifier: 'channable',
    industry: 'Ecommerce software',
    markets: ['Remote'],
  },
];

/** Providers with a working adapter but no verified public boards to seed. */
export const STARTER_COMPANY_REGISTRY: SourceConfigInput[] = EMPLOYER_BOARDS.map((board) => ({
  ...board,
  sourceKind: 'employer_ats' as const,
  priority: SOURCE_PRIORITY.EMPLOYER_ATS,
}));

export const UNSEEDED_PROVIDERS = ['smartrecruiters', 'workable', 'custom_json'] as const;

/**
 * Board-wide sources that carry many employers' jobs.
 *
 * Each was verified live before inclusion, and each carries the attribution its
 * publisher asks for. Remotive additionally states a usage limit — a few
 * requests a day — which is enforced by `minScanIntervalMinutes` rather than
 * left to the global scan setting.
 */
export const STARTER_AGGREGATE_SOURCES: SourceConfigInput[] = [
  {
    name: 'Remote OK',
    provider: 'remoteok',
    sourceKind: 'aggregate_api',
    identifier: 'api',
    priority: SOURCE_PRIORITY.AGGREGATE_BOARD,
    markets: ['Remote'],
    attribution: { text: 'Jobs via Remote OK', url: 'https://remoteok.com' },
    notes:
      'Their API terms require linking back to the Remote OK URL and naming them as the source.',
  },
  ...WWR_FEEDS.filter((f) => f.id !== 'all').map((feed) => ({
    name: `We Work Remotely — ${feed.label}`,
    provider: 'weworkremotely' as const,
    sourceKind: 'rss' as const,
    identifier: feed.id,
    priority: SOURCE_PRIORITY.CURATED_BOARD,
    markets: ['Remote'],
    attribution: WWR_ATTRIBUTION,
    // The all-jobs feed is offered but disabled: it duplicates these entirely
    // and only adds postings outside engineering.
    enabled: feed.id !== 'all',
  })),
  {
    name: 'We Work Remotely — All jobs',
    provider: 'weworkremotely',
    sourceKind: 'rss',
    identifier: 'all',
    priority: SOURCE_PRIORITY.CURATED_BOARD,
    markets: ['Remote'],
    attribution: WWR_ATTRIBUTION,
    enabled: false,
    notes: 'Superset of the category feeds. Enable only if you want non-engineering roles.',
  },
  {
    name: 'Remotive — Software Development',
    provider: 'remotive',
    sourceKind: 'aggregate_api',
    identifier: 'software-dev',
    priority: SOURCE_PRIORITY.CURATED_BOARD,
    markets: ['Remote'],
    attribution: REMOTIVE_ATTRIBUTION,
    minScanIntervalMinutes: REMOTIVE_MIN_INTERVAL_MINUTES,
    notes: 'Remotive asks for at most 4 requests a day, and delays listings by 24 hours by design.',
  },
  {
    name: 'Remotive — DevOps & Sysadmin',
    provider: 'remotive',
    sourceKind: 'aggregate_api',
    identifier: 'devops',
    priority: SOURCE_PRIORITY.CURATED_BOARD,
    markets: ['Remote'],
    attribution: REMOTIVE_ATTRIBUTION,
    minScanIntervalMinutes: REMOTIVE_MIN_INTERVAL_MINUTES,
  },
  {
    name: 'Jobicy — US Engineering',
    provider: 'jobicy',
    sourceKind: 'aggregate_api',
    identifier: 'geo=usa&industry=engineering',
    priority: SOURCE_PRIORITY.AGGREGATE_BOARD,
    markets: ['Remote'],
    attribution: JOBICY_ATTRIBUTION,
    notes: 'Jobicy asks that application links point at the job URL they supply.',
  },
  {
    name: 'Jobicy — US Dev & Engineering (all levels)',
    provider: 'jobicy',
    sourceKind: 'aggregate_api',
    identifier: 'geo=usa&industry=dev',
    priority: SOURCE_PRIORITY.AGGREGATE_BOARD,
    markets: ['Remote'],
    attribution: JOBICY_ATTRIBUTION,
    enabled: false,
  },
  {
    name: 'USAJOBS — Federal technology roles',
    provider: 'usajobs',
    sourceKind: 'aggregate_api',
    identifier: 'all',
    priority: SOURCE_PRIORITY.OFFICIAL_GOVERNMENT,
    markets: ['Remote'],
    attribution: USAJOBS_ATTRIBUTION,
    requiresApiKey: true,
    // Off until a key is configured, so a first scan never reports a failure
    // the user has no way to fix.
    enabled: false,
    notes: 'Needs a free API key from developer.usajobs.gov. Configure it in Settings.',
  },
];

/**
 * Boards that are genuinely useful but offer no route JobOS is willing to take
 * automatically. Seeded disabled-for-scanning but present, so the reasoning is
 * visible rather than the source silently missing.
 */
export const STARTER_DISCOVERY_SOURCES: SourceConfigInput[] = DISCOVERY_SOURCES.map((source) => ({
  name: source.label,
  provider: source.id as SourceConfigInput['provider'],
  sourceKind: 'discovery' as const,
  identifier: source.id,
  priority: SOURCE_PRIORITY.DISCOVERY,
  markets: ['Remote'],
  ...(source.attribution ? { attribution: source.attribution } : {}),
  notes: source.rationale,
}));

/** Everything a first run should load. */
export const STARTER_REGISTRY: SourceConfigInput[] = [
  ...STARTER_COMPANY_REGISTRY,
  ...STARTER_AGGREGATE_SOURCES,
  ...STARTER_DISCOVERY_SOURCES,
];
