/**
 * JSON columns are stored as TEXT. These helpers keep parsing failures from
 * taking down a query: a corrupted cell degrades to the fallback and the row
 * still renders, which matters for a local database the user can edit or
 * restore from a backup.
 */
export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (value === null || value === undefined || value === '') return fallback;
  try {
    const parsed: unknown = JSON.parse(value);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function stringifyJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export function parseStringArray(value: string | null | undefined): string[] {
  const parsed = parseJson<unknown>(value, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((v): v is string => typeof v === 'string');
}

export const nowIso = (): string => new Date().toISOString();
