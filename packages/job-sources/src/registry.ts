import type { SourceConfig, SourceKind, SourceProvider } from '@jobos/shared';
import { AppError } from '@jobos/shared';
import type { JobSourceAdapter } from './types.js';
import { ashbyAdapter } from './adapters/ashby.js';
import { leverAdapter } from './adapters/lever.js';
import { greenhouseAdapter } from './adapters/greenhouse.js';
import { smartRecruitersAdapter } from './adapters/smartrecruiters.js';
import { workableAdapter } from './adapters/workable.js';
import { recruiteeAdapter } from './adapters/recruitee.js';
import { customJsonAdapter } from './adapters/custom-json.js';
import { remoteOkAdapter } from './adapters/remoteok.js';
import { weWorkRemotelyAdapter } from './adapters/weworkremotely.js';
import { remotiveAdapter } from './adapters/remotive.js';
import { jobicyAdapter } from './adapters/jobicy.js';
import { usaJobsAdapter } from './adapters/usajobs.js';
import { jsonLdPageAdapter } from './adapters/jsonld-page.js';
import { discoveryAdapter, DISCOVERY_SOURCES } from './adapters/discovery.js';

export const ADAPTERS: JobSourceAdapter[] = [
  ashbyAdapter,
  leverAdapter,
  greenhouseAdapter,
  smartRecruitersAdapter,
  workableAdapter,
  recruiteeAdapter,
  customJsonAdapter,
  remoteOkAdapter,
  weWorkRemotelyAdapter,
  remotiveAdapter,
  jobicyAdapter,
  usaJobsAdapter,
  jsonLdPageAdapter,
];

const BY_ID = new Map<SourceProvider, JobSourceAdapter>(ADAPTERS.map((a) => [a.id, a]));

export function getAdapter(provider: SourceProvider): JobSourceAdapter {
  const adapter = BY_ID.get(provider);
  if (!adapter) throw new AppError('VALIDATION', `No adapter is registered for "${provider}"`);
  return adapter;
}

export function findAdapter(source: Pick<SourceConfig, 'provider'>): JobSourceAdapter | null {
  const adapter = ADAPTERS.find((a) => a.canHandle(source));
  if (adapter) return adapter;
  // Discovery sources share one no-op adapter so they appear in the Sources
  // list with honest zero counts rather than as scan failures.
  return DISCOVERY_SOURCES.some((d) => d.id === source.provider) ? discoveryAdapter : null;
}

export function adapterOptions(): { id: SourceProvider; label: string; identifierHint: string }[] {
  return ADAPTERS.map((a) => ({ id: a.id, label: a.label, identifierHint: a.identifierHint }));
}

/**
 * Recognise a pasted careers URL and turn it into a registry entry.
 *
 * Adding companies is the main manual chore in this app, so accepting the URL
 * a user already has in their clipboard removes the need to know what an ATS
 * slug is.
 */
export function parseBoardUrl(
  input: string,
): { provider: SourceProvider; identifier: string; sourceKind: SourceKind } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);

  if (host.endsWith('ashbyhq.com') && segments[0]) {
    return { provider: 'ashby', identifier: segments[0], sourceKind: 'employer_ats' };
  }
  if (host.endsWith('lever.co') && segments[0]) {
    return { provider: 'lever', identifier: segments[0], sourceKind: 'employer_ats' };
  }
  if (host.endsWith('greenhouse.io')) {
    // boards.greenhouse.io/<token> and job-boards.greenhouse.io/<token>
    const token = segments[0] === 'embed' ? url.searchParams.get('for') : segments[0];
    if (token) return { provider: 'greenhouse', identifier: token, sourceKind: 'employer_ats' };
  }
  if (host.endsWith('smartrecruiters.com') && segments[0]) {
    return { provider: 'smartrecruiters', identifier: segments[0], sourceKind: 'employer_ats' };
  }
  if (host.endsWith('workable.com') && segments[0]) {
    return { provider: 'workable', identifier: segments[0], sourceKind: 'employer_ats' };
  }
  if (host.endsWith('recruitee.com')) {
    const subdomain = host.replace('.recruitee.com', '');
    if (subdomain && subdomain !== 'www')
      return { provider: 'recruitee', identifier: subdomain, sourceKind: 'employer_ats' };
  }
  return null;
}
