/** Per-source outcome of one scan run. */
export interface ScanSourceResult {
  sourceId: number;
  sourceName: string;
  provider: string;
  ok: boolean;
  fetched: number;
  added: number;
  updated: number;
  duplicates: number;
  /** Jobs where this source took over the canonical record from a weaker one. */
  promotions: number;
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
  /** Total canonical promotions across the run. */
  jobsPromoted: number;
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
