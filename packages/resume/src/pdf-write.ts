import { deflateSync } from 'node:zlib';

/**
 * A minimal PDF writer for tailored resumes.
 *
 * JobOS ships no PDF library, for the same reason it ships no XML one: the
 * document being produced is simple, and the alternative is a large dependency
 * for a job this size. Only the standard 14 fonts are used, which need no
 * embedding — Helvetica is present in every conforming reader.
 *
 * Deliberately not supported: images, colour beyond greyscale, tables, and
 * anything needing a font file. A resume is text in a column, and keeping the
 * writer to that keeps it auditable.
 */

export interface PdfTextStyle {
  size: number;
  bold?: boolean;
  /** Space above this block, in points. */
  spaceBefore?: number;
  /** Indent from the left margin, in points. */
  indent?: number;
  /** 0 = black, 1 = white. */
  grey?: number;
}

export type PdfBlock =
  | { kind: 'text'; text: string; style: PdfTextStyle }
  | { kind: 'rule'; spaceBefore?: number }
  | { kind: 'space'; height: number };

export interface PdfDocumentOptions {
  /** US Letter by default, in points. */
  pageWidth?: number;
  pageHeight?: number;
  margin?: number;
  title?: string;
}

const DEFAULTS = { pageWidth: 612, pageHeight: 792, margin: 54 };

/**
 * Character widths for Helvetica, in 1/1000 em.
 *
 * Needed because text is wrapped here rather than by a layout engine, and
 * measuring in characters rather than width overflows the column on capitals
 * and underflows badly on punctuation. Only the printable ASCII range is
 * tabulated; anything else falls back to the average.
 */
const HELVETICA_WIDTHS: Record<string, number> = {
  ' ': 278,
  '!': 278,
  '"': 355,
  '#': 556,
  $: 556,
  '%': 889,
  '&': 667,
  "'": 191,
  '(': 333,
  ')': 333,
  '*': 389,
  '+': 584,
  ',': 278,
  '-': 333,
  '.': 278,
  '/': 278,
  '0': 556,
  '1': 556,
  '2': 556,
  '3': 556,
  '4': 556,
  '5': 556,
  '6': 556,
  '7': 556,
  '8': 556,
  '9': 556,
  ':': 278,
  ';': 278,
  '<': 584,
  '=': 584,
  '>': 584,
  '?': 556,
  '@': 1015,
  A: 667,
  B: 667,
  C: 722,
  D: 722,
  E: 667,
  F: 611,
  G: 778,
  H: 722,
  I: 278,
  J: 500,
  K: 667,
  L: 556,
  M: 833,
  N: 722,
  O: 778,
  P: 667,
  Q: 778,
  R: 722,
  S: 667,
  T: 611,
  U: 722,
  V: 667,
  W: 944,
  X: 667,
  Y: 667,
  Z: 611,
  '[': 278,
  '\\': 278,
  ']': 278,
  '^': 469,
  _: 556,
  '`': 333,
  a: 556,
  b: 556,
  c: 500,
  d: 556,
  e: 556,
  f: 278,
  g: 556,
  h: 556,
  i: 222,
  j: 222,
  k: 500,
  l: 222,
  m: 833,
  n: 556,
  o: 556,
  p: 556,
  q: 556,
  r: 333,
  s: 500,
  t: 278,
  u: 556,
  v: 500,
  w: 722,
  x: 500,
  y: 500,
  z: 500,
  '{': 334,
  '|': 260,
  '}': 334,
  '~': 584,
};

const AVERAGE_WIDTH = 556;
/** Bold Helvetica is wider; a flat factor is close enough for a resume. */
const BOLD_FACTOR = 1.06;

export function measureText(text: string, size: number, bold = false): number {
  let width = 0;
  for (const char of text) width += HELVETICA_WIDTHS[char] ?? AVERAGE_WIDTH;
  return (width / 1000) * size * (bold ? BOLD_FACTOR : 1);
}

/** Break text into lines that fit `maxWidth`, breaking overlong words. */
export function wrapText(text: string, maxWidth: number, size: number, bold = false): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (measureText(candidate, size, bold) <= maxWidth) {
      line = candidate;
      continue;
    }

    if (line) lines.push(line);

    // A single word longer than the column (a URL, usually) is split rather
    // than allowed to run off the page.
    if (measureText(word, size, bold) > maxWidth) {
      let chunk = '';
      for (const char of word) {
        if (measureText(chunk + char, size, bold) > maxWidth && chunk) {
          lines.push(chunk);
          chunk = char;
        } else {
          chunk += char;
        }
      }
      line = chunk;
    } else {
      line = word;
    }
  }

  if (line) lines.push(line);
  return lines;
}

/** Escape the three characters that are structural inside a PDF string. */
function escapePdfString(text: string): string {
  return text.replace(/([\\()])/g, '\\$1');
}

/**
 * Reduce text to what the standard Helvetica encoding can render.
 *
 * A resume routinely contains typographic quotes, en dashes, and accented
 * names. Without a mapping these emit as mojibake, so the common ones are
 * transliterated and anything still outside the range is dropped rather than
 * printed as a wrong glyph.
 */
export function toLatin1(text: string): string {
  const replacements: Record<string, string> = {
    '‘': "'",
    '’': "'",
    '“': '"',
    '”': '"',
    '–': '-',
    '—': '-',
    '…': '...',
    ' ': ' ',
    '•': '-',
    '→': '->',
    '×': 'x',
  };
  let out = '';
  for (const char of text) {
    const mapped = replacements[char] ?? char;
    for (const c of mapped) {
      const code = c.codePointAt(0) ?? 0;
      // Latin-1 printable ranges only.
      if ((code >= 32 && code <= 126) || (code >= 160 && code <= 255)) out += c;
    }
  }
  return out;
}

interface PlacedLine {
  text: string;
  x: number;
  y: number;
  size: number;
  bold: boolean;
  grey: number;
}

interface PlacedRule {
  y: number;
  x1: number;
  x2: number;
}

/**
 * Lay blocks out into pages and render a PDF.
 *
 * Layout is a single column with a fixed leading ratio — enough for a resume
 * and nothing more. Blocks never split mid-line: a line that would cross the
 * bottom margin starts the next page instead.
 */
export function renderPdf(blocks: PdfBlock[], options: PdfDocumentOptions = {}): Buffer {
  const { pageWidth, pageHeight, margin } = { ...DEFAULTS, ...options };
  const columnWidth = pageWidth - margin * 2;
  const bottom = margin;

  const pages: { lines: PlacedLine[]; rules: PlacedRule[] }[] = [];
  let lines: PlacedLine[] = [];
  let rules: PlacedRule[] = [];
  let y = pageHeight - margin;

  const newPage = (): void => {
    pages.push({ lines, rules });
    lines = [];
    rules = [];
    y = pageHeight - margin;
  };

  for (const block of blocks) {
    if (block.kind === 'space') {
      y -= block.height;
      continue;
    }

    if (block.kind === 'rule') {
      y -= block.spaceBefore ?? 6;
      if (y < bottom) newPage();
      rules.push({ y, x1: margin, x2: pageWidth - margin });
      y -= 6;
      continue;
    }

    const { size, bold = false, spaceBefore = 0, indent = 0, grey = 0 } = block.style;
    const leading = size * 1.28;
    y -= spaceBefore;

    const wrapped = wrapText(toLatin1(block.text), columnWidth - indent, size, bold);
    for (const line of wrapped) {
      if (y - leading < bottom) newPage();
      y -= leading;
      lines.push({ text: line, x: margin + indent, y, size, bold, grey });
    }
  }

  pages.push({ lines, rules });

  return assemble(pages, pageWidth, pageHeight, options.title ?? 'Resume');
}

function assemble(
  pages: { lines: PlacedLine[]; rules: PlacedRule[] }[],
  pageWidth: number,
  pageHeight: number,
  title: string,
): Buffer {
  const streams = pages.map((page) => {
    const parts: string[] = [];

    for (const rule of page.rules) {
      parts.push(`0.75 G 0.5 w ${rule.x1} ${rule.y} m ${rule.x2} ${rule.y} l S`);
    }

    for (const line of page.lines) {
      const font = line.bold ? '/F2' : '/F1';
      const grey = line.grey.toFixed(2);
      parts.push(
        `BT ${grey} g ${font} ${line.size} Tf ${line.x} ${line.y} Td (${escapePdfString(line.text)}) Tj ET`,
      );
    }

    return deflateSync(Buffer.from(parts.join('\n'), 'latin1'));
  });

  // Object layout: 1 catalog, 2 pages, 3..(2+n) page objects, then contents,
  // then the two fonts.
  const pageCount = pages.length;
  const firstPageObj = 3;
  const firstContentObj = firstPageObj + pageCount;
  const fontRegular = firstContentObj + pageCount;
  const fontBold = fontRegular + 1;

  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let position = 0;

  const push = (text: string | Buffer): void => {
    const buffer = typeof text === 'string' ? Buffer.from(text, 'latin1') : text;
    chunks.push(buffer);
    position += buffer.length;
  };

  const object = (number: number, body: string, stream?: Buffer): void => {
    offsets[number] = position;
    push(`${number} 0 obj\n${body}\n`);
    if (stream) {
      push('stream\n');
      push(stream);
      push('\nendstream\n');
    }
    push('endobj\n');
  };

  push('%PDF-1.4\n');

  const kids = Array.from({ length: pageCount }, (_, i) => `${firstPageObj + i} 0 R`).join(' ');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);

  for (let i = 0; i < pageCount; i++) {
    object(
      firstPageObj + i,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
        `/Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> ` +
        `/Contents ${firstContentObj + i} 0 R >>`,
    );
  }

  for (let i = 0; i < pageCount; i++) {
    object(
      firstContentObj + i,
      `<< /Length ${streams[i]!.length} /Filter /FlateDecode >>`,
      streams[i]!,
    );
  }

  object(
    fontRegular,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );
  object(
    fontBold,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  );

  const infoObj = fontBold + 1;
  object(infoObj, `<< /Title (${escapePdfString(toLatin1(title))}) /Producer (JobOS) >>`);

  const xrefStart = position;
  const total = infoObj + 1;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) {
    xref += `${String(offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`;
  }
  push(xref);
  push(
    `trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
  );

  return Buffer.concat(chunks);
}
