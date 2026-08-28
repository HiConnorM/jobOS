import type { MetroArea, NormalizedJob, SourceConfig, SourceProvider } from '@jobos/shared';
import type { HttpClient } from './http.js';

/** Credentials for the optional providers that require a key. */
export interface SourceCredentials {
  usajobs?: { apiKey: string; email: string };
}

export interface FetchContext {
  http: HttpClient;
  /** Supplied only for sources the user has configured a key for. */
  credentials?: SourceCredentials;
  /** Configured metros, so adapters can resolve locations while normalising. */
  metros: MetroArea[];
  signal?: AbortSignal;
  /** Skip the rate limiter — used by the "Test source" action. */
  immediate?: boolean;
}

/**
 * The contract every job source implements.
 *
 * Adapters are responsible for one thing: turning a provider's payload into
 * {@link NormalizedJob}s. They do not touch the database, decide about
 * duplicates, or score anything — that keeps a new source cheap to add and
 * testable against a stored fixture with no network access.
 */
export interface JobSourceAdapter {
  id: SourceProvider;
  label: string;
  /** Human-readable hint shown in the Add Source form. */
  identifierHint: string;
  canHandle(source: Pick<SourceConfig, 'provider'>): boolean;
  /** The URL this adapter would call — surfaced in diagnostics. */
  endpointFor(identifier: string): string;
  fetchJobs(source: SourceConfig, context: FetchContext): Promise<NormalizedJob[]>;
}

export type RawRecord = Record<string, unknown>;

/** Narrow an unknown JSON value without resorting to `any`. */
export function asRecord(value: unknown): RawRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as RawRecord)
    : null;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function asBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}
