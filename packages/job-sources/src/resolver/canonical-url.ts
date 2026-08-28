import type { SourceProvider } from '@jobos/shared';
import { employerDomainFromUrl } from '@jobos/shared';
import type { HttpClient } from '../http.js';
import { extractJobPostings } from '../feeds/jsonld.js';

/**
 * Resolve an aggregator or discovery URL to the employer's own posting.
 *
 * The governing rule is that a URL is never invented. Every result traces to
 * something actually observed — a redirect that was followed, a `<link
 * rel="canonical">` the page published, or JSON-LD the employer wrote. When no
 * signal is strong enough, the aggregator URL is kept and the caller is told
 * why, because sending someone to a guessed application form is worse than
 * sending them to the listing they already had.
 */

/** Host patterns that identify an applicant tracking system. */
const ATS_PATTERNS: {
  re: RegExp;
  provider: SourceProvider;
  extract: (url: URL) => string | null;
}[] = [
  {
    re: /(^|\.)ashbyhq\.com$/,
    provider: 'ashby',
    extract: (url) => url.pathname.split('/').filter(Boolean)[0] ?? null,
  },
  {
    re: /(^|\.)lever\.co$/,
    provider: 'lever',
    extract: (url) => url.pathname.split('/').filter(Boolean)[0] ?? null,
  },
  {
    re: /(^|\.)greenhouse\.io$/,
    provider: 'greenhouse',
    extract: (url) => {
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments[0] === 'embed') return url.searchParams.get('for');
      return segments[0] ?? null;
    },
  },
  {
    re: /(^|\.)smartrecruiters\.com$/,
    provider: 'smartrecruiters',
    extract: (url) => url.pathname.split('/').filter(Boolean)[0] ?? null,
  },
  {
    re: /(^|\.)workable\.com$/,
    provider: 'workable',
    extract: (url) => url.pathname.split('/').filter(Boolean)[0] ?? null,
  },
  {
    re: /(^|\.)recruitee\.com$/,
    provider: 'recruitee',
    extract: (url) => url.hostname.replace(/\.recruitee\.com$/, '') || null,
  },
];

/** Enterprise platforms worth recognising even without a dedicated adapter. */
const ENTERPRISE_ATS =
  /(^|\.)(myworkdayjobs|myworkdaysite|icims|jobvite|bamboohr|paylocity|dayforcehcm|successfactors|oraclecloud|taleo|brassring|ultipro|adp)\.(com|net)$/;

export type ResolutionConfidence = 'high' | 'medium' | 'low' | 'none';

export interface CanonicalResolution {
  /** The best application URL found. Falls back to the input. */
  url: string;
  /** How the URL was arrived at. */
  via: 'input' | 'redirect' | 'canonical_link' | 'jsonld' | 'ats_pattern';
  confidence: ResolutionConfidence;
  /** The ATS provider recognised, when the URL is one. */
  atsProvider: SourceProvider | null;
  /** The board slug, when it could be read from the URL. */
  atsIdentifier: string | null;
  employerName: string | null;
  employerDomain: string | null;
  /** Whether the result differs from the URL given. */
  resolved: boolean;
  note: string;
}

/**
 * Recognise an ATS URL without any network access.
 *
 * Cheap and completely reliable, so it runs first: if an aggregator already
 * links straight at a Greenhouse board, there is nothing to look up.
 */
export function identifyAts(rawUrl: string): {
  provider: SourceProvider;
  identifier: string;
} | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  for (const pattern of ATS_PATTERNS) {
    if (!pattern.re.test(host)) continue;
    const identifier = pattern.extract(url);
    if (identifier) return { provider: pattern.provider, identifier };
  }
  return null;
}

export function isEnterpriseAts(rawUrl: string): boolean {
  try {
    return ENTERPRISE_ATS.test(new URL(rawUrl).hostname.toLowerCase());
  } catch {
    return false;
  }
}

export interface ResolveOptions {
  http: HttpClient;
  signal?: AbortSignal;
  /** Skip the network entirely; pattern matching only. */
  offline?: boolean;
}

/**
 * Resolve a job URL to the employer's own posting where possible.
 *
 * Never throws: an unreachable page yields the input URL with confidence
 * `none`, because a discovery record with an aggregator link is still useful.
 */
export async function resolveCanonicalUrl(
  inputUrl: string,
  options: ResolveOptions,
): Promise<CanonicalResolution> {
  const base: CanonicalResolution = {
    url: inputUrl,
    via: 'input',
    confidence: 'none',
    atsProvider: null,
    atsIdentifier: null,
    employerName: null,
    employerDomain: employerDomainFromUrl(inputUrl),
    resolved: false,
    note: 'Kept the original URL.',
  };

  // 1. The URL is already an ATS posting.
  const direct = identifyAts(inputUrl);
  if (direct) {
    return {
      ...base,
      via: 'ats_pattern',
      confidence: 'high',
      atsProvider: direct.provider,
      atsIdentifier: direct.identifier,
      note: `Already a ${direct.provider} posting.`,
    };
  }
  if (isEnterpriseAts(inputUrl)) {
    return {
      ...base,
      via: 'ats_pattern',
      confidence: 'high',
      note: 'Already an employer applicant-tracking URL.',
    };
  }

  if (options.offline) return base;

  // 2. Fetch and read what the page itself declares.
  let html: string;
  try {
    html = await options.http.fetchText(inputUrl, {
      ...(options.signal ? { signal: options.signal } : {}),
      immediate: true,
    });
  } catch (err) {
    return {
      ...base,
      note: `Could not fetch the page: ${err instanceof Error ? err.message : 'error'}`,
    };
  }

  // 3. JSON-LD is the strongest signal — the employer wrote it.
  const postings = extractJobPostings(html);
  const posting = postings[0];
  if (posting) {
    const applyUrl = posting.url && posting.directApply !== false ? posting.url : null;
    const target = applyUrl ?? posting.employerUrl ?? null;
    const targetAts = target ? identifyAts(target) : null;

    if (target && target !== inputUrl) {
      return {
        url: target,
        via: 'jsonld',
        // An ATS destination is verifiable; a bare employer URL is a hint.
        confidence: targetAts ? 'high' : 'medium',
        atsProvider: targetAts?.provider ?? null,
        atsIdentifier: targetAts?.identifier ?? null,
        employerName: posting.employerName,
        employerDomain: employerDomainFromUrl(posting.employerUrl) ?? employerDomainFromUrl(target),
        resolved: true,
        note: 'Resolved from the page’s JobPosting markup.',
      };
    }

    // Markup present but pointing at itself: still worth the employer name.
    return {
      ...base,
      confidence: 'medium',
      employerName: posting.employerName,
      employerDomain: employerDomainFromUrl(posting.employerUrl) ?? base.employerDomain,
      note: 'Read the employer from JobPosting markup; the URL is unchanged.',
    };
  }

  // 4. A declared canonical link is weaker but still the site's own statement.
  const canonical = extractCanonicalLink(html, inputUrl);
  if (canonical && canonical !== inputUrl) {
    const canonicalAts = identifyAts(canonical);
    return {
      url: canonical,
      via: 'canonical_link',
      confidence: canonicalAts ? 'high' : 'low',
      atsProvider: canonicalAts?.provider ?? null,
      atsIdentifier: canonicalAts?.identifier ?? null,
      employerName: null,
      employerDomain: employerDomainFromUrl(canonical),
      resolved: true,
      note: 'Followed the page’s canonical link.',
    };
  }

  return { ...base, note: 'No canonical signal found; kept the original URL.' };
}

/** Read `<link rel="canonical">`, ignoring anything that is not http(s). */
export function extractCanonicalLink(html: string, baseUrl: string): string | null {
  const match =
    /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*\bhref\s*=\s*["']([^"']+)["']/i.exec(html) ??
    /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\brel\s*=\s*["']canonical["']/i.exec(html);
  if (!match?.[1]) return null;

  try {
    const resolved = new URL(match[1], baseUrl);
    return /^https?:$/.test(resolved.protocol) ? resolved.toString() : null;
  } catch {
    return null;
  }
}
