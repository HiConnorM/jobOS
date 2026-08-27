import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { AppError } from '@jobos/shared';
import { sha256 } from '@jobos/shared/node';
import { extractPdfText } from './pdf-text.js';
import { parseResume, type ParsedResume } from './profile.js';

export interface ImportedResume extends ParsedResume {
  filename: string;
  path: string;
  hash: string;
  characterCount: number;
}

const SUPPORTED_EXTENSIONS = new Set(['.pdf', '.txt', '.md']);

/**
 * Read a resume from disk and parse it.
 *
 * The file is read in-process and never copied anywhere: JobOS records only the
 * path and a content hash, so the user's resume stays where they put it and the
 * app has no private copy to leak.
 */
export async function importResumeFile(path: string): Promise<ImportedResume> {
  const extension = extname(path).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(extension)) {
    throw new AppError(
      'VALIDATION',
      `Unsupported resume format "${extension}". Use PDF, TXT, or Markdown.`,
    );
  }

  let buffer: Buffer;
  try {
    buffer = await readFile(path);
  } catch (err) {
    throw new AppError('NOT_FOUND', `Could not read ${basename(path)}: ${(err as Error).message}`);
  }

  if (buffer.length === 0) throw new AppError('RESUME_PARSE', 'That file is empty');

  const text = extension === '.pdf' ? extractPdfText(buffer).text : buffer.toString('utf8');

  if (text.trim().length < 100) {
    throw new AppError(
      'RESUME_PARSE',
      'Very little text was extracted — the file may be a scan or empty.',
    );
  }

  const filename = basename(path);
  const parsed = parseResume(text, { fallbackName: filenameToName(filename) });

  return {
    ...parsed,
    filename,
    path,
    hash: sha256(buffer.toString('base64')),
    characterCount: text.length,
  };
}

/** "Connor_Morgan_Software_Engi.pdf" → "Connor Morgan", as a last-resort name. */
function filenameToName(filename: string): string | undefined {
  const stem = filename.replace(extname(filename), '').replace(/[_-]+/g, ' ');
  const words = stem
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]{2,}$/.test(w))
    .slice(0, 2);
  if (words.length < 2) return undefined;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}
