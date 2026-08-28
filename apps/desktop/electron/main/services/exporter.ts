import { copyFile, writeFile } from 'node:fs/promises';
import type { JobOsStore } from '@jobos/database';

/**
 * Local export helpers.
 *
 * Because everything lives on this machine, "export" means writing a file the
 * user chose — there is no upload path anywhere in JobOS.
 */

/**
 * Serialise a row set to CSV.
 *
 * Fields are always quoted and inner quotes doubled. A leading =, +, -, or @ is
 * prefixed with a quote so a spreadsheet does not interpret a job title or note
 * as a formula, which is a real injection vector when the text came from a
 * third-party job board.
 */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';

  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return '""';
    let text = String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  };

  const header = columns.map(escape).join(',');
  const body = rows.map((row) => columns.map((column) => escape(row[column])).join(',')).join('\n');
  return `${header}\n${body}\n`;
}

export async function exportJobsCsv(store: JobOsStore, path: string): Promise<number> {
  const rows = store.jobs.allForExport();
  await writeFile(path, toCsv(rows), 'utf8');
  return rows.length;
}

export async function exportApplicationsCsv(store: JobOsStore, path: string): Promise<number> {
  const rows = store.applications.allForExport();
  await writeFile(path, toCsv(rows), 'utf8');
  return rows.length;
}

/** A complete JSON snapshot, suitable for backup or moving to another machine. */
export async function exportJson(store: JobOsStore, path: string): Promise<void> {
  const snapshot = {
    exportedAt: new Date().toISOString(),
    schemaVersion: 1,
    settings: store.settings.getAll(),
    candidate: store.candidate.getDossier(),
    resumes: store.resumes.list(),
    searchProfiles: store.searchProfiles.list(),
    employers: store.employers.list(),
    sources: store.sources.list(),
    savedAnswers: store.savedAnswers.list(),
    feedback: store.feedback.listAll(),
    jobs: store.jobs.allForExport(),
    applications: store.applications.allForExport(),
    scanHistory: store.scans.history(50),
  };
  await writeFile(path, JSON.stringify(snapshot, null, 2), 'utf8');
}

/**
 * Copy the SQLite file itself.
 *
 * `VACUUM INTO` is used rather than a plain file copy because the database runs
 * in WAL mode: copying the .db alone would miss committed data still sitting in
 * the write-ahead log, producing a backup that silently loses recent work.
 */
export async function exportDatabase(store: JobOsStore, path: string): Promise<void> {
  try {
    store.raw.prepare('VACUUM INTO ?').run(path);
  } catch {
    // VACUUM INTO fails if the target exists; checkpoint and copy instead.
    store.raw.pragma('wal_checkpoint(TRUNCATE)');
    await copyFile(store.path, path);
  }
}
