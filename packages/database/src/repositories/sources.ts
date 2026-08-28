import type {
  Employer,
  SourceAttribution,
  SourceConfig,
  SourceConfigInput,
  SourceKind,
  SourceProvider,
} from '@jobos/shared';
import {
  AppError,
  defaultPriorityForKind,
  employerDomainFromUrl,
  normalizeEmployerName,
} from '@jobos/shared';
import { asc, eq, sql } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import { employers, sourceConfigs } from '../schema.js';
import { nowIso, parseJson, parseStringArray } from '../json.js';

type EmployerRow = typeof employers.$inferSelect;
type SourceRow = typeof sourceConfigs.$inferSelect;

function toEmployer(row: EmployerRow): Employer {
  return {
    id: row.id,
    normalizedName: row.normalizedName,
    displayName: row.displayName,
    domain: row.domain,
    careerPageUrl: row.careerPageUrl,
    industry: row.industry,
    notes: row.notes,
    createdAt: row.createdAt,
  };
}

function toSourceConfig(row: SourceRow): SourceConfig {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider as SourceProvider,
    sourceKind: row.sourceKind as SourceKind,
    identifier: row.identifier,
    employerId: row.employerId,
    enabled: row.enabled,
    priority: row.priority,
    scanInterval: row.scanInterval,
    minScanIntervalMinutes: row.minScanIntervalMinutes,
    attribution:
      row.attributionText && row.attributionUrl
        ? { text: row.attributionText, url: row.attributionUrl }
        : null,
    markets: parseStringArray(row.markets),
    config: parseJson<Record<string, unknown>>(row.config, {}),
    requiresApiKey: row.requiresApiKey,
    notes: row.notes,
    lastScanAt: row.lastScanAt,
    lastSuccessAt: row.lastSuccessAt,
    lastError: row.lastError,
    lastJobCount: row.lastJobCount,
    createdAt: row.createdAt,
  };
}

/**
 * Employer identity, independent of where their jobs were found.
 *
 * `resolve` is the important method: aggregate boards report the same employer
 * under slightly different names ("Acme", "Acme Inc.", "ACME"), and each one
 * becoming a separate employer would break cross-source deduplication exactly
 * where it matters most.
 */
export class EmployerRepository {
  constructor(private readonly db: JobOsDatabase) {}

  list(): Employer[] {
    return this.db
      .select()
      .from(employers)
      .orderBy(asc(employers.displayName))
      .all()
      .map(toEmployer);
  }

  get(id: number): Employer | null {
    const row = this.db.select().from(employers).where(eq(employers.id, id)).get();
    return row ? toEmployer(row) : null;
  }

  findByName(name: string): Employer | null {
    const normalized = normalizeEmployerName(name);
    if (!normalized) return null;
    const row = this.db
      .select()
      .from(employers)
      .where(eq(employers.normalizedName, normalized))
      .get();
    return row ? toEmployer(row) : null;
  }

  findByDomain(domain: string): Employer | null {
    const row = this.db.select().from(employers).where(eq(employers.domain, domain)).get();
    return row ? toEmployer(row) : null;
  }

  /**
   * Find or create the employer for a name, enriching it as better information
   * arrives. An aggregate board rarely knows the careers URL; the employer's own
   * ATS does, and whichever learns it first fills the gap for the other.
   */
  resolve(input: {
    name: string;
    domain?: string | null;
    careerPageUrl?: string | null;
    industry?: string | null;
  }): Employer {
    const displayName = input.name.trim();
    const normalized = normalizeEmployerName(displayName);
    if (!normalized) throw new AppError('VALIDATION', 'An employer needs a name');

    const domain = input.domain ?? employerDomainFromUrl(input.careerPageUrl);

    const existing = this.findByName(displayName) ?? (domain ? this.findByDomain(domain) : null);

    if (existing) {
      // Only ever fill in blanks — never overwrite what the user has curated.
      const patch: Partial<EmployerRow> = {};
      if (!existing.domain && domain) patch.domain = domain;
      if (!existing.careerPageUrl && input.careerPageUrl) patch.careerPageUrl = input.careerPageUrl;
      if (!existing.industry && input.industry) patch.industry = input.industry;
      if (Object.keys(patch).length > 0) {
        this.db.update(employers).set(patch).where(eq(employers.id, existing.id)).run();
        return this.get(existing.id)!;
      }
      return existing;
    }

    const row = this.db
      .insert(employers)
      .values({
        normalizedName: normalized,
        displayName,
        domain: domain ?? null,
        careerPageUrl: input.careerPageUrl ?? null,
        industry: input.industry ?? null,
      })
      .onConflictDoUpdate({
        target: employers.normalizedName,
        set: { displayName },
      })
      .returning()
      .get();
    return toEmployer(row);
  }

  update(id: number, patch: Partial<Omit<Employer, 'id' | 'createdAt'>>): Employer {
    const values: Record<string, unknown> = {};
    if (patch.displayName !== undefined) {
      values.displayName = patch.displayName;
      values.normalizedName = normalizeEmployerName(patch.displayName);
    }
    if (patch.domain !== undefined) values.domain = patch.domain;
    if (patch.careerPageUrl !== undefined) values.careerPageUrl = patch.careerPageUrl;
    if (patch.industry !== undefined) values.industry = patch.industry;
    if (patch.notes !== undefined) values.notes = patch.notes;

    if (Object.keys(values).length > 0) {
      this.db.update(employers).set(values).where(eq(employers.id, id)).run();
    }
    const updated = this.get(id);
    if (!updated) throw new AppError('NOT_FOUND', `Employer ${id} does not exist`);
    return updated;
  }

  count(): number {
    const row = this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM employers`);
    return row?.n ?? 0;
  }
}

/** The configured sources JobOS scans. */
export class SourceConfigRepository {
  constructor(
    private readonly db: JobOsDatabase,
    private readonly employers: EmployerRepository,
  ) {}

  list(): SourceConfig[] {
    return this.db
      .select()
      .from(sourceConfigs)
      .orderBy(asc(sourceConfigs.sourceKind), asc(sourceConfigs.name))
      .all()
      .map(toSourceConfig);
  }

  listEnabled(): SourceConfig[] {
    return this.list().filter((s) => s.enabled);
  }

  listByKind(kind: SourceKind): SourceConfig[] {
    return this.list().filter((s) => s.sourceKind === kind);
  }

  get(id: number): SourceConfig | null {
    const row = this.db.select().from(sourceConfigs).where(eq(sourceConfigs.id, id)).get();
    return row ? toSourceConfig(row) : null;
  }

  findBySource(provider: string, identifier: string): SourceConfig | null {
    const row = this.db
      .select()
      .from(sourceConfigs)
      .where(
        sql`${sourceConfigs.provider} = ${provider} AND ${sourceConfigs.identifier} = ${identifier}`,
      )
      .get();
    return row ? toSourceConfig(row) : null;
  }

  /**
   * Create or update a source.
   *
   * An `employer_ats` source implies an employer, so one is resolved (or
   * created) automatically — the user should not have to register a company
   * separately just to scan its board.
   */
  save(input: SourceConfigInput & { id?: number }): SourceConfig {
    const kind = input.sourceKind;
    const employerId =
      input.employerId ??
      (kind === 'employer_ats'
        ? this.employers.resolve({
            name: input.employerName ?? input.name,
            careerPageUrl: input.careerPageUrl ?? null,
            industry: input.industry ?? null,
          }).id
        : null);

    const values = {
      name: input.name.trim(),
      provider: input.provider,
      sourceKind: kind,
      identifier: input.identifier.trim(),
      employerId,
      enabled: input.enabled ?? true,
      priority: input.priority ?? defaultPriorityForKind(kind),
      scanInterval: input.scanInterval ?? null,
      minScanIntervalMinutes: input.minScanIntervalMinutes ?? null,
      attributionText: input.attribution?.text ?? null,
      attributionUrl: input.attribution?.url ?? null,
      markets: JSON.stringify(input.markets ?? []),
      config: JSON.stringify(input.config ?? {}),
      requiresApiKey: input.requiresApiKey ?? false,
      notes: input.notes ?? null,
    };

    if (input.id !== undefined) {
      if (!this.get(input.id)) throw new AppError('NOT_FOUND', `Source ${input.id} does not exist`);
      this.db.update(sourceConfigs).set(values).where(eq(sourceConfigs.id, input.id)).run();
      return this.get(input.id)!;
    }

    const row = this.db
      .insert(sourceConfigs)
      .values(values)
      .onConflictDoUpdate({
        target: [sourceConfigs.provider, sourceConfigs.identifier],
        set: {
          name: values.name,
          markets: values.markets,
          enabled: values.enabled,
          priority: values.priority,
          config: values.config,
        },
      })
      .returning()
      .get();
    return toSourceConfig(row);
  }

  /**
   * Bulk import. Existing (provider, identifier) pairs are skipped rather than
   * overwritten, so re-importing a starter registry never discards user edits.
   */
  importMany(entries: SourceConfigInput[]): { added: number; skipped: number; errors: string[] } {
    let added = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const entry of entries) {
      try {
        if (!entry?.name?.trim() || !entry?.identifier?.trim() || !entry?.provider) {
          errors.push(`Skipped malformed entry: ${JSON.stringify(entry).slice(0, 120)}`);
          continue;
        }
        if (this.findBySource(entry.provider, entry.identifier.trim())) {
          skipped++;
          continue;
        }
        this.save(entry);
        added++;
      } catch (err) {
        errors.push(
          `${entry?.name ?? 'unknown'}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return { added, skipped, errors };
  }

  setEnabled(id: number, enabled: boolean): SourceConfig {
    this.db.update(sourceConfigs).set({ enabled }).where(eq(sourceConfigs.id, id)).run();
    const updated = this.get(id);
    if (!updated) throw new AppError('NOT_FOUND', `Source ${id} does not exist`);
    return updated;
  }

  /**
   * Remove a source and any job it alone vouched for.
   *
   * Occurrences cascade away with the source. A job that another source still
   * lists is kept — that is the whole point of tracking occurrences separately.
   * A job left with no occurrence at all is deleted, because nothing remains
   * that can refresh or close it, and an unverifiable posting is worse than
   * none. The employer row is deliberately left behind: it may be referenced by
   * other sources, and it carries user-curated fields.
   */
  delete(id: number): void {
    this.db.run(sql`
      DELETE FROM job_source_occurrences WHERE source_config_id = ${id}
    `);
    this.db.run(sql`
      DELETE FROM jobs
      WHERE NOT EXISTS (
        SELECT 1 FROM job_source_occurrences o WHERE o.job_id = jobs.id
      )
    `);
    this.db.delete(sourceConfigs).where(eq(sourceConfigs.id, id)).run();
  }

  recordScanResult(
    id: number,
    result: { ok: boolean; jobCount: number; error: string | null },
  ): void {
    const timestamp = nowIso();
    this.db
      .update(sourceConfigs)
      .set({
        lastScanAt: timestamp,
        lastSuccessAt: result.ok ? timestamp : undefined,
        lastError: result.ok ? null : (result.error ?? 'Unknown error'),
        lastJobCount: result.ok ? result.jobCount : undefined,
      })
      .where(eq(sourceConfigs.id, id))
      .run();
  }

  /**
   * Whether a source may be scanned right now.
   *
   * Some providers publish a usage limit — Remotive asks for a few requests a
   * day, not hourly polling. Honouring that is a condition of using the feed,
   * so the floor is enforced here rather than left to the scheduler.
   */
  isDueForScan(source: SourceConfig, now = new Date()): boolean {
    if (!source.enabled) return false;
    if (source.minScanIntervalMinutes === null || !source.lastSuccessAt) return true;
    const last = new Date(source.lastSuccessAt).getTime();
    if (Number.isNaN(last)) return true;
    return now.getTime() - last >= source.minScanIntervalMinutes * 60_000;
  }

  count(): number {
    const row = this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM source_configs`);
    return row?.n ?? 0;
  }

  countEnabled(): number {
    const row = this.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM source_configs WHERE enabled = 1`,
    );
    return row?.n ?? 0;
  }

  /** Attribution strings that must be displayed for currently enabled sources. */
  requiredAttributions(): SourceAttribution[] {
    const seen = new Set<string>();
    const out: SourceAttribution[] = [];
    for (const source of this.listEnabled()) {
      if (!source.attribution) continue;
      if (seen.has(source.attribution.url)) continue;
      seen.add(source.attribution.url);
      out.push(source.attribution);
    }
    return out;
  }
}
