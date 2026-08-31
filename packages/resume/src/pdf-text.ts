import { inflateRawSync, inflateSync } from 'node:zlib';
import { AppError } from '@jobos/shared';

/**
 * A self-contained PDF text extractor.
 *
 * JobOS ships no PDF library and shells out to nothing: a resume is the most
 * private file the user owns, so it is parsed in-process with only Node's own
 * zlib. That rules out `pdftotext`/poppler as an install requirement too, which
 * matters for a local-first app that must work on a clean machine.
 *
 * The approach is the standard one for text-bearing PDFs:
 *   1. find every indirect object and inflate its stream;
 *   2. read the /ToUnicode CMaps so subset-font glyph ids map back to text;
 *   3. walk the content streams' text-showing operators;
 *   4. group the emitted runs by their y position into lines.
 *
 * Scanned/image-only PDFs contain no text operators and yield nothing — that is
 * reported rather than silently producing an empty profile.
 */

interface PdfObject {
  dict: string;
  data: Buffer | null;
}

interface TextRun {
  x: number;
  y: number;
  text: string;
  /** Which page the run came from. Pages share a y-coordinate space, so runs
   * must be grouped per page before being ordered vertically. */
  page: number;
}

export interface PdfExtractionResult {
  text: string;
  /** Ordered lines, useful for section detection. */
  lines: string[];
  characterCount: number;
}

export function extractPdfText(buffer: Buffer): PdfExtractionResult {
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new AppError('RESUME_PARSE', 'That file does not look like a PDF');
  }

  const objects = collectObjects(buffer);
  const fontCMaps = collectFontCMaps(objects);
  const nameToCMap = bindFontNames(objects, fontCMaps);
  const runs = collectTextRuns(objects, nameToCMap);

  if (runs.length === 0) {
    throw new AppError(
      'RESUME_PARSE',
      'No selectable text found in this PDF. If it is a scan, export a text-based PDF and try again.',
    );
  }

  const lines = groupIntoLines(runs);
  const text = lines.join('\n');
  return { text, lines, characterCount: text.length };
}

// ---------------------------------------------------------------------------
// Object and stream collection
// ---------------------------------------------------------------------------

function collectObjects(buffer: Buffer): Map<number, PdfObject> {
  const objects = new Map<number, PdfObject>();
  const source = buffer.toString('latin1');
  const objectRe = /(\d+)\s+(\d+)\s+obj\b/g;

  let match: RegExpExecArray | null;
  while ((match = objectRe.exec(source)) !== null) {
    const number = Number.parseInt(match[1]!, 10);
    const bodyStart = match.index + match[0].length;
    const endIndex = source.indexOf('endobj', bodyStart);
    const body = source.slice(bodyStart, endIndex === -1 ? bodyStart + 8000 : endIndex);

    const streamOffset = body.indexOf('stream');
    let data: Buffer | null = null;

    if (streamOffset !== -1) {
      let start = bodyStart + streamOffset + 'stream'.length;
      if (buffer[start] === 0x0d) start++;
      if (buffer[start] === 0x0a) start++;
      const end = buffer.indexOf('endstream', start);
      if (end !== -1) {
        data = inflate(buffer.subarray(start, end));
      }
    }

    objects.set(number, { dict: streamOffset === -1 ? body : body.slice(0, streamOffset), data });
  }

  return objects;
}

function inflate(raw: Buffer): Buffer | null {
  try {
    return inflateSync(raw);
  } catch {
    try {
      return inflateRawSync(raw);
    } catch {
      // Uncompressed or an unsupported filter; the caller simply skips it.
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// Font mapping
// ---------------------------------------------------------------------------

type CMap = Map<string, string>;

function collectFontCMaps(objects: Map<number, PdfObject>): Map<number, CMap> {
  const result = new Map<number, CMap>();
  for (const [number, object] of objects) {
    if (!/\/Type\s*\/Font/.test(object.dict)) continue;
    const reference = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(object.dict);
    if (!reference) continue;
    const target = objects.get(Number.parseInt(reference[1]!, 10));
    if (target?.data) result.set(number, parseCMap(target.data.toString('latin1')));
  }
  return result;
}

function parseCMap(text: string): CMap {
  const map: CMap = new Map();

  const charBlocks = /beginbfchar([\s\S]*?)endbfchar/g;
  let block: RegExpExecArray | null;
  while ((block = charBlocks.exec(text)) !== null) {
    const pairs = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let pair: RegExpExecArray | null;
    while ((pair = pairs.exec(block[1]!)) !== null) {
      map.set(pair[1]!.toUpperCase(), hexToUnicode(pair[2]!));
    }
  }

  const rangeBlocks = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((block = rangeBlocks.exec(text)) !== null) {
    const ranges = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let range: RegExpExecArray | null;
    while ((range = ranges.exec(block[1]!)) !== null) {
      const low = Number.parseInt(range[1]!, 16);
      const high = Number.parseInt(range[2]!, 16);
      const base = Number.parseInt(range[3]!, 16);
      const width = range[1]!.length;
      // Guard against a malformed range asking for millions of entries.
      if (high < low || high - low > 65_535) continue;
      for (let code = low; code <= high; code++) {
        map.set(
          code.toString(16).toUpperCase().padStart(width, '0'),
          String.fromCharCode(base + (code - low)),
        );
      }
    }
  }

  return map;
}

function hexToUnicode(hex: string): string {
  let out = '';
  for (let i = 0; i < hex.length; i += 4) {
    const code = Number.parseInt(hex.slice(i, i + 4), 16);
    if (Number.isFinite(code)) out += String.fromCharCode(code);
  }
  return out;
}

/**
 * Map resource names (/F1, /F2) to their CMaps.
 *
 * The /Font entry inside /Resources is often an indirect reference rather than
 * an inline dictionary, so both forms have to be followed. Getting this wrong
 * silently decodes every heading with the wrong font's map, which produces
 * plausible-looking gibberish rather than an obvious failure.
 */
function bindFontNames(
  objects: Map<number, PdfObject>,
  fontCMaps: Map<number, CMap>,
): Map<string, CMap> {
  const nameToCMap = new Map<string, CMap>();

  const bind = (text: string): void => {
    const references = /\/(F\d+)\s+(\d+)\s+\d+\s+R/g;
    let reference: RegExpExecArray | null;
    while ((reference = references.exec(text)) !== null) {
      const cmap = fontCMaps.get(Number.parseInt(reference[2]!, 10));
      if (cmap) nameToCMap.set(reference[1]!, cmap);
    }
  };

  for (const object of objects.values()) {
    const inline = /\/Font\s*<<([\s\S]*?)>>/.exec(object.dict);
    if (inline) bind(inline[1]!);

    const indirect = /\/Font\s+(\d+)\s+\d+\s+R/.exec(object.dict);
    if (indirect) {
      const target = objects.get(Number.parseInt(indirect[1]!, 10));
      if (target) bind(target.dict);
    }
  }

  if (nameToCMap.size === 0 && fontCMaps.size > 0) {
    // No resource mapping found: merge every CMap as a best effort.
    const merged: CMap = new Map();
    for (const cmap of fontCMaps.values()) {
      for (const [key, value] of cmap) if (!merged.has(key)) merged.set(key, value);
    }
    nameToCMap.set('*', merged);
  }

  return nameToCMap;
}

// ---------------------------------------------------------------------------
// Content stream walking
// ---------------------------------------------------------------------------

const TOKEN_RE = new RegExp(
  [
    String.raw`\/(F\d+)\s+[\d.]+\s+Tf`,
    String.raw`(-?[\d.]+)\s+(-?[\d.]+)\s+Td`,
    String.raw`(-?[\d.]+)\s+(-?[\d.]+)\s+TD`,
    String.raw`\[((?:[^\[\]\\]|\\.)*)\]\s*TJ`,
    String.raw`(\((?:[^()\\]|\\.)*\))\s*Tj`,
    String.raw`(<[0-9A-Fa-f\s]*>)\s*Tj`,
  ].join('|'),
  'g',
);

/**
 * Work out which content stream belongs to which page, in reading order.
 *
 * Every page restarts the y coordinate at the top of the sheet, so without this
 * the runs from page two sort in among page one's by height — a two-page resume
 * comes out interleaved line by line, and every section boundary is destroyed.
 *
 * The page tree is authoritative, so it is consulted first: /Type /Page objects
 * name their /Contents. Object order in the file is only the fallback, for a
 * PDF whose tree cannot be read.
 */
function resolvePageOrder(objects: Map<number, PdfObject>): Map<number, number> {
  const pageOfObject = new Map<number, number>();
  let pageIndex = 0;

  for (const [number, object] of objects) {
    if (!/\/Type\s*\/Page\b/.test(object.dict)) continue;

    // /Contents is either one reference or an array of them.
    const single = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(object.dict);
    const array = /\/Contents\s*\[([^\]]*)\]/.exec(object.dict);
    const refs: number[] = [];

    if (array?.[1]) {
      for (const ref of array[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
        refs.push(Number.parseInt(ref[1]!, 10));
      }
    } else if (single?.[1]) {
      refs.push(Number.parseInt(single[1], 10));
    }

    if (refs.length === 0) continue;
    for (const ref of refs) pageOfObject.set(ref, pageIndex);
    pageIndex++;
    void number;
  }

  return pageOfObject;
}

function collectTextRuns(
  objects: Map<number, PdfObject>,
  nameToCMap: Map<string, CMap>,
): TextRun[] {
  const runs: TextRun[] = [];
  const pageOfObject = resolvePageOrder(objects);
  // Fallback ordering for a PDF whose page tree could not be read: streams are
  // numbered in the order they appear in the file, which is usually page order.
  let fallbackPage = 0;

  for (const [number, object] of objects) {
    if (!object.data) continue;
    const content = object.data.toString('latin1');
    // Content streams show text; CMap streams merely describe it.
    if (!content.includes('Tf') || content.includes('beginbfchar')) continue;

    const page = pageOfObject.get(number) ?? fallbackPage++;

    let current: TextRun | null = null;
    let font = '*';

    TOKEN_RE.lastIndex = 0;
    let token: RegExpExecArray | null;
    while ((token = TOKEN_RE.exec(content)) !== null) {
      const [, fontName, tdX, tdY, tdcX, tdcY, arrayBody, literal, hex] = token;

      if (fontName) {
        font = fontName;
        continue;
      }
      if (tdX !== undefined && tdY !== undefined) {
        current = { x: Number.parseFloat(tdX), y: Number.parseFloat(tdY), text: '', page };
        runs.push(current);
        continue;
      }
      if (tdcX !== undefined && tdcY !== undefined) {
        current = { x: Number.parseFloat(tdcX), y: Number.parseFloat(tdcY), text: '', page };
        runs.push(current);
        continue;
      }

      const cmap = nameToCMap.get(font) ?? nameToCMap.get('*') ?? new Map<string, string>();
      const emit = (value: string): void => {
        let target = current;
        if (!target) {
          target = { x: 0, y: 0, text: '', page };
          runs.push(target);
          current = target;
        }
        target.text += value;
      };

      if (arrayBody !== undefined) {
        const parts = /<[0-9A-Fa-f\s]*>|\((?:[^()\\]|\\.)*\)|-?[\d.]+/g;
        let part: RegExpExecArray | null;
        while ((part = parts.exec(arrayBody)) !== null) {
          const value = part[0];
          if (value.startsWith('<')) emit(decodeHex(value, cmap));
          else if (value.startsWith('(')) emit(decodeLiteral(value.slice(1, -1)));
          // A large negative kern is how PDFs encode a space between runs.
          else if (Number.parseFloat(value) < -150) emit(' ');
        }
      } else if (literal !== undefined) {
        emit(decodeLiteral(literal.slice(1, -1)));
      } else if (hex !== undefined) {
        emit(decodeHex(hex, cmap));
      }
    }
  }

  return runs;
}

function decodeHex(token: string, cmap: CMap): string {
  const hex = token.replace(/[<>\s]/g, '').toUpperCase();
  let out = '';
  for (let i = 0; i < hex.length; i += 2) {
    const code = hex.slice(i, i + 2);
    out += cmap.get(code) ?? '';
  }
  return out;
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  b: '\b',
  f: '\f',
  '(': '(',
  ')': ')',
  '\\': '\\',
};

function decodeLiteral(value: string): string {
  return value.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_match, group: string) => {
    if (/^[0-7]+$/.test(group)) return String.fromCharCode(Number.parseInt(group, 8));
    return ESCAPES[group] ?? group;
  });
}

/**
 * How far apart two runs' baselines may be and still count as one line. Wide
 * enough for the sub-point drift between a left-aligned title and its
 * right-aligned date; narrow enough not to merge adjacent lines of body text,
 * which sit ~10pt apart in a typical resume.
 */
const BASELINE_TOLERANCE = 2.5;

/**
 * Group runs into lines, page by page.
 *
 * PDF y increases upward, so lines within a page sort descending. Pages are
 * kept separate first: every page restarts y at the top of the sheet, so
 * sorting all runs together interleaves page two into page one line by line and
 * destroys every section boundary — which is what a two-page resume hits.
 *
 * Runs on the same baseline are ordered by x, which handles a right-aligned
 * date sitting on the same line as a job title.
 */
function groupIntoLines(runs: TextRun[]): string[] {
  const pages = new Map<number, TextRun[]>();
  for (const run of runs) {
    if (!run.text.trim()) continue;
    const bucket = pages.get(run.page);
    if (bucket) bucket.push(run);
    else pages.set(run.page, [run]);
  }

  const lines: string[] = [];
  for (const [, pageRuns] of [...pages.entries()].sort((a, b) => a[0] - b[0])) {
    // Cluster by proximity rather than by fixed buckets. A right-aligned date
    // is often a fraction of a point off the baseline of the job title it sits
    // beside, and fixed bucketing splits them onto separate lines — which then
    // reads as a role with no dates and a stray date with no role.
    const sorted = [...pageRuns].sort((a, b) => b.y - a.y);
    const rows: TextRun[][] = [];
    for (const run of sorted) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(row[0]!.y - run.y) <= BASELINE_TOLERANCE) row.push(run);
      else rows.push([run]);
    }

    for (const bucket of rows) {
      const line = bucket
        .sort((a, b) => a.x - b.x)
        .map((r) => r.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (line.length > 0) lines.push(line);
    }
  }

  return lines;
}
