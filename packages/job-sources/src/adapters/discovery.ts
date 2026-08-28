import type { JobSourceAdapter } from '../types.js';
import { AppError } from '@jobos/shared';

/**
 * Discovery and manual sources.
 *
 * These have no automated fetch. Each exists because a board is genuinely
 * useful for finding roles but does not offer a route JobOS is willing to take
 * — no documented feed, a robots policy that excludes automated collection, or
 * an authenticated private API that would have to be reverse-engineered.
 *
 * Rather than pretend otherwise, they are first-class sources that open a
 * search in the browser and accept a pasted job URL. The URL resolver then
 * tries to find the employer's own posting, which becomes canonical; the
 * discovery source is retained as `discoveredVia`.
 *
 * The investigation behind each decision is recorded in docs/JOB_SOURCES.md.
 */
export interface DiscoverySourceDefinition {
  id: string;
  label: string;
  /** A search URL the user can open, with {query} substituted. */
  searchUrlTemplate: string;
  /** Why this is discovery-only rather than an automated adapter. */
  rationale: string;
  /** Default search terms for a technology job search. */
  defaultQuery: string;
  attribution?: { text: string; url: string };
}

export const DISCOVERY_SOURCES: DiscoverySourceDefinition[] = [
  {
    id: 'hiringcafe',
    label: 'HiringCafe',
    searchUrlTemplate: 'https://hiring.cafe/?q={query}',
    rationale:
      'Their robots.txt disallows /viewjob/, /company/, and every search-state URL, and the only job data route is an undocumented private frontend API. Used for discovery; the employer posting it points at becomes canonical.',
    defaultQuery: 'software engineer remote',
  },
  {
    id: 'nodesk',
    label: 'NoDesk',
    searchUrlTemplate: 'https://nodesk.co/remote-jobs/engineering/',
    rationale:
      'No public feed exists (every conventional RSS path 404s) and robots.txt disallows a broad set of automated collectors while signalling ai-train=no. Automated collection is not clearly permitted, so this stays discovery-only.',
    defaultQuery: 'software engineer',
  },
  {
    id: 'remote100k',
    label: 'Remote100K',
    searchUrlTemplate: 'https://remote100k.com/',
    rationale:
      'robots.txt disallows /api/, and their sitemap lists only static pages — no per-job URLs — so there is no permitted structured route to the listings. Valuable for US remote roles at $100K+, so kept as a discovery source.',
    defaultQuery: 'engineering',
  },
  {
    id: 'ratracerebellion',
    label: 'Rat Race Rebellion',
    searchUrlTemplate: 'https://ratracerebellion.com/?s={query}',
    rationale:
      'Their listings are editorial write-ups that link to official employer postings. Copying those summaries as a job description would misattribute their writing, so JobOS uses them only to find the employer link.',
    defaultQuery: 'software developer',
    attribution: { text: 'Discovered via Rat Race Rebellion', url: 'https://ratracerebellion.com' },
  },
  {
    id: 'arc',
    label: 'Arc',
    searchUrlTemplate: 'https://arc.dev/remote-jobs?q={query}',
    rationale:
      'robots.txt permits crawling with a 10-second delay but there is no documented public job API. Arc also republishes listings from other boards, so its records are treated as discovery and deduplicated aggressively against the original.',
    defaultQuery: 'backend engineer',
  },
  {
    id: 'wellfound',
    label: 'Wellfound',
    searchUrlTemplate: 'https://wellfound.com/jobs?query={query}',
    rationale:
      'No public API, and their job data sits behind an authenticated interface. JobOS does not automate logins or reverse-engineer private endpoints, so this is search-and-import only.',
    defaultQuery: 'software engineer',
  },
  {
    id: 'contra',
    label: 'Contra',
    searchUrlTemplate: 'https://contra.com/opportunities?search={query}',
    rationale:
      'Freelance project work rather than employment. Imported opportunities are classified as freelance_project so project rates are never compared against annual salaries.',
    defaultQuery: 'software development',
  },
  {
    id: 'linkedin_manual',
    label: 'LinkedIn (manual only)',
    searchUrlTemplate: 'https://www.linkedin.com/jobs/search/?keywords={query}',
    rationale:
      'JobOS never scrapes LinkedIn, automates its login, or touches Easy Apply. A LinkedIn URL can be pasted in; where it resolves to an employer career page, that page becomes canonical.',
    defaultQuery: 'software engineer',
  },
];

export function discoverySource(id: string): DiscoverySourceDefinition | null {
  return DISCOVERY_SOURCES.find((s) => s.id === id) ?? null;
}

/** Build the browser URL for a discovery search. */
export function discoverySearchUrl(id: string, query?: string): string {
  const source = discoverySource(id);
  if (!source) throw new AppError('NOT_FOUND', `Unknown discovery source "${id}"`);
  return source.searchUrlTemplate.replace(
    '{query}',
    encodeURIComponent(query ?? source.defaultQuery),
  );
}

/**
 * A discovery source never fetches on a scan.
 *
 * Returning an empty list rather than throwing keeps these visible in the
 * Sources list with honest zero counts, instead of appearing as failures.
 */
export const discoveryAdapter: JobSourceAdapter = {
  id: 'hiringcafe',
  label: 'Discovery source',
  identifierHint: 'Discovery source id',
  canHandle: (source) => DISCOVERY_SOURCES.some((d) => d.id === source.provider),
  endpointFor: (identifier) => discoverySearchUrl(identifier),
  fetchJobs: async () => [],
};
