import type { AppSettings, ScoreWeights } from '@jobos/shared';
import { DEFAULT_METRO_AREAS, DEFAULT_SCORE_WEIGHTS } from '@jobos/shared';
import { eq } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import { settings } from '../schema.js';
import { nowIso, parseJson } from '../json.js';

export const DEFAULT_SETTINGS: AppSettings = {
  scanInterval: 'every_3_hours',
  scanOnStartup: false,
  requestsPerMinute: 30,
  scoreWeights: DEFAULT_SCORE_WEIGHTS,
  theme: 'system',
  minSalary: 90_000,
  preferredSalary: 130_000,
  ignoreUnknownSalary: true,
  metroAreas: DEFAULT_METRO_AREAS,
  aiProvider: 'none',
  aiBaseUrl: 'http://127.0.0.1:11434',
  aiModel: 'llama3.1',
  onboardingComplete: false,
  dataDirectory: null,
};

/**
 * Settings live in a key/value table rather than a single row so that adding a
 * setting never needs a migration, and an unknown key from a newer version is
 * simply ignored on downgrade.
 */
export class SettingsRepository {
  constructor(private readonly db: JobOsDatabase) {}

  getAll(): AppSettings {
    const rows = this.db.select().from(settings).all();
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    const result = { ...DEFAULT_SETTINGS };

    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AppSettings)[]) {
      const raw = stored.get(key);
      if (raw === undefined) continue;
      const fallback = DEFAULT_SETTINGS[key];
      (result as Record<string, unknown>)[key] = parseJson(raw, fallback);
    }

    // Guard against a partially-written weights object from an older version.
    result.scoreWeights = { ...DEFAULT_SCORE_WEIGHTS, ...(result.scoreWeights as ScoreWeights) };
    if (!Array.isArray(result.metroAreas) || result.metroAreas.length === 0) {
      result.metroAreas = DEFAULT_METRO_AREAS;
    }
    return result;
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const timestamp = nowIso();
    this.db.transaction((tx) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) continue;
        const serialized = JSON.stringify(value);
        tx.insert(settings)
          .values({ key, value: serialized, updatedAt: timestamp })
          .onConflictDoUpdate({
            target: settings.key,
            set: { value: serialized, updatedAt: timestamp },
          })
          .run();
      }
    });
    return this.getAll();
  }

  getRaw(key: string): string | null {
    const row = this.db.select().from(settings).where(eq(settings.key, key)).get();
    return row?.value ?? null;
  }

  setRaw(key: string, value: string): void {
    const timestamp = nowIso();
    this.db
      .insert(settings)
      .values({ key, value, updatedAt: timestamp })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: timestamp } })
      .run();
  }
}
