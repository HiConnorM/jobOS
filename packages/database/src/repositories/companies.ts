import type { AtsProvider, CompanySource, CompanySourceInput } from '@jobos/shared';
import { AppError } from '@jobos/shared';
import { asc, eq, sql } from 'drizzle-orm';
import type { JobOsDatabase } from '../client.js';
import { companies } from '../schema.js';
import { nowIso, parseStringArray } from '../json.js';

type CompanyRow = typeof companies.$inferSelect;

function toCompanySource(row: CompanyRow): CompanySource {
  return {
    id: row.id,
    name: row.name,
    provider: row.provider as AtsProvider,
    identifier: row.identifier,
    markets: parseStringArray(row.markets),
    industry: row.industry,
    careerPageUrl: row.careerPageUrl,
    enabled: row.enabled,
    lastScanAt: row.lastScanAt,
    lastSuccessAt: row.lastSuccessAt,
    lastError: row.lastError,
    lastJobCount: row.lastJobCount,
    notes: row.notes,
    createdAt: row.createdAt,
  };
}

export class CompanyRepository {
  constructor(private readonly db: JobOsDatabase) {}

  list(): CompanySource[] {
    return this.db.select().from(companies).orderBy(asc(companies.name)).all().map(toCompanySource);
  }

  listEnabled(): CompanySource[] {
    return this.db
      .select()
      .from(companies)
      .where(eq(companies.enabled, true))
      .orderBy(asc(companies.name))
      .all()
      .map(toCompanySource);
  }

  get(id: number): CompanySource | null {
    const row = this.db.select().from(companies).where(eq(companies.id, id)).get();
    return row ? toCompanySource(row) : null;
  }

  findBySource(provider: string, identifier: string): CompanySource | null {
    const row = this.db
      .select()
      .from(companies)
      .where(sql`${companies.provider} = ${provider} AND ${companies.identifier} = ${identifier}`)
      .get();
    return row ? toCompanySource(row) : null;
  }

  save(input: CompanySourceInput & { id?: number }): CompanySource {
    const values = {
      name: input.name.trim(),
      provider: input.provider,
      identifier: input.identifier.trim(),
      markets: JSON.stringify(input.markets ?? []),
      industry: input.industry ?? null,
      careerPageUrl: input.careerPageUrl ?? null,
      enabled: input.enabled ?? true,
      notes: input.notes ?? null,
    };

    if (input.id !== undefined) {
      const existing = this.get(input.id);
      if (!existing) throw new AppError('NOT_FOUND', `Company ${input.id} does not exist`);
      this.db.update(companies).set(values).where(eq(companies.id, input.id)).run();
      return this.get(input.id)!;
    }

    const row = this.db
      .insert(companies)
      .values(values)
      .onConflictDoUpdate({
        target: [companies.provider, companies.identifier],
        set: {
          name: values.name,
          markets: values.markets,
          industry: values.industry,
          enabled: values.enabled,
        },
      })
      .returning()
      .get();
    return toCompanySource(row);
  }

  /**
   * Bulk-import a registry.
   *
   * Existing (provider, identifier) pairs are skipped rather than overwritten,
   * so importing a starter registry on top of a customised one never discards
   * the user's own edits. Individual bad rows are reported and the rest apply.
   */
  importMany(entries: CompanySourceInput[]): { added: number; skipped: number; errors: string[] } {
    let added = 0;
    let skipped = 0;
    const errors: string[] = [];

    this.db.transaction((tx) => {
      for (const entry of entries) {
        if (!entry?.name?.trim() || !entry?.identifier?.trim() || !entry?.provider) {
          errors.push(`Skipped malformed entry: ${JSON.stringify(entry).slice(0, 120)}`);
          continue;
        }
        const existing = tx
          .select({ id: companies.id })
          .from(companies)
          .where(
            sql`${companies.provider} = ${entry.provider} AND ${companies.identifier} = ${entry.identifier.trim()}`,
          )
          .get();
        if (existing) {
          skipped++;
          continue;
        }
        tx.insert(companies)
          .values({
            name: entry.name.trim(),
            provider: entry.provider,
            identifier: entry.identifier.trim(),
            markets: JSON.stringify(entry.markets ?? []),
            industry: entry.industry ?? null,
            careerPageUrl: entry.careerPageUrl ?? null,
            enabled: entry.enabled ?? true,
            notes: entry.notes ?? null,
          })
          .run();
        added++;
      }
    });

    return { added, skipped, errors };
  }

  setEnabled(id: number, enabled: boolean): CompanySource {
    this.db.update(companies).set({ enabled }).where(eq(companies.id, id)).run();
    const updated = this.get(id);
    if (!updated) throw new AppError('NOT_FOUND', `Company ${id} does not exist`);
    return updated;
  }

  delete(id: number): void {
    this.db.delete(companies).where(eq(companies.id, id)).run();
  }

  recordScanResult(
    id: number,
    result: { ok: boolean; jobCount: number; error: string | null },
  ): void {
    const timestamp = nowIso();
    this.db
      .update(companies)
      .set({
        lastScanAt: timestamp,
        lastSuccessAt: result.ok ? timestamp : undefined,
        lastError: result.ok ? null : (result.error ?? 'Unknown error'),
        lastJobCount: result.ok ? result.jobCount : undefined,
      })
      .where(eq(companies.id, id))
      .run();
  }

  count(): number {
    const row = this.db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM ${companies}`);
    return row?.n ?? 0;
  }

  countEnabled(): number {
    const row = this.db.get<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM ${companies} WHERE ${companies.enabled} = 1`,
    );
    return row?.n ?? 0;
  }
}
