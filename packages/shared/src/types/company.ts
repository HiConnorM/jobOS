import type { AtsProvider } from './job.js';

export interface CompanySource {
  id: number;
  name: string;
  provider: AtsProvider;
  /** Board slug, or a full URL for `custom_json`. */
  identifier: string;
  markets: string[];
  industry: string | null;
  careerPageUrl: string | null;
  enabled: boolean;
  lastScanAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastJobCount: number | null;
  notes: string | null;
  createdAt: string;
}

/** Shape accepted by the JSON/CSV company-registry importer. */
export interface CompanySourceInput {
  name: string;
  provider: AtsProvider;
  identifier: string;
  markets?: string[];
  industry?: string | null;
  careerPageUrl?: string | null;
  enabled?: boolean;
  notes?: string | null;
}

export interface ScanSourceResult {
  companyId: number;
  companyName: string;
  provider: AtsProvider;
  ok: boolean;
  fetched: number;
  added: number;
  updated: number;
  duplicates: number;
  error: string | null;
  durationMs: number;
}

export interface ScanRunSummary {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  sourcesTotal: number;
  sourcesSucceeded: number;
  sourcesFailed: number;
  jobsFetched: number;
  jobsAdded: number;
  jobsUpdated: number;
  jobsClosed: number;
  durationMs: number | null;
  results: ScanSourceResult[];
}

export type ScanInterval = 'manual' | 'hourly' | 'every_3_hours' | 'every_6_hours' | 'daily';

export const SCAN_INTERVAL_LABELS: Record<ScanInterval, string> = {
  manual: 'Manual only',
  hourly: 'Every hour',
  every_3_hours: 'Every 3 hours',
  every_6_hours: 'Every 6 hours',
  daily: 'Daily',
};

export const SCAN_INTERVAL_MS: Record<ScanInterval, number | null> = {
  manual: null,
  hourly: 60 * 60 * 1000,
  every_3_hours: 3 * 60 * 60 * 1000,
  every_6_hours: 6 * 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
};
