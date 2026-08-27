const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  middot: '·',
  eacute: 'é',
  reg: '®',
  copy: '©',
  trade: '™',
  deg: '°',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
};

/**
 * Decode HTML entities. Runs repeatedly because some ATS providers
 * double-encode their descriptions (Greenhouse serves `&lt;p&gt;` inside a
 * JSON string), and a single pass would leave literal tags in the output.
 */
export function decodeHtmlEntities(input: string, maxPasses = 3): string {
  let out = input;
  for (let pass = 0; pass < maxPasses; pass++) {
    const next = out.replace(
      /&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});/g,
      (match, body: string) => {
        if (body.startsWith('#x') || body.startsWith('#X')) {
          const code = Number.parseInt(body.slice(2), 16);
          return Number.isFinite(code) && code > 0 ? safeFromCodePoint(code) : match;
        }
        if (body.startsWith('#')) {
          const code = Number.parseInt(body.slice(1), 10);
          return Number.isFinite(code) && code > 0 ? safeFromCodePoint(code) : match;
        }
        return NAMED_ENTITIES[body.toLowerCase()] ?? match;
      },
    );
    if (next === out) break;
    out = next;
  }
  return out;
}

function safeFromCodePoint(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

const BLOCK_TAGS =
  /<\/?(p|div|section|article|header|footer|ul|ol|table|tr|h[1-6]|blockquote|pre)\b[^>]*>/gi;

/**
 * Convert a job-description HTML blob into readable plain text.
 *
 * This deliberately keeps line structure: bullet lists and paragraph breaks
 * carry meaning for requirement detection (a "Requirements:" heading followed
 * by bullets is how required-vs-preferred skills are told apart), so collapsing
 * everything to one line would lose real signal.
 */
export function htmlToText(html: string): string {
  if (!html) return '';
  let text = html;
  text = text.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/li\s*>/gi, '\n');
  text = text.replace(/<li\b[^>]*>/gi, '• ');
  text = text.replace(BLOCK_TAGS, '\n');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeHtmlEntities(text);
  text = text.replace(/\r\n?/g, '\n');
  // \u00a0 is a non-breaking space, which job boards emit constantly.
  text = text.replace(/[ \t\u00a0]+/g, ' ');
  text = text
    .split('\n')
    .map((line) => line.trim())
    .join('\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

/**
 * Strip tags JobOS will not render while keeping basic formatting. Used for the
 * job-detail pane, where readable structure is worth more than raw fidelity.
 */
export function sanitizeDescriptionHtml(html: string): string {
  if (!html) return '';
  let out = html;
  out = out.replace(
    /<(script|style|iframe|object|embed|form|input|button)[^>]*>[\s\S]*?<\/\1>/gi,
    '',
  );
  out = out.replace(/<(script|style|iframe|object|embed|form|input|button)[^>]*\/?>/gi, '');
  // Strip event handlers and javascript: URLs rather than trusting remote markup.
  out = out.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/(href|src)\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi, '$1="#"');
  return out.trim();
}

/** Lowercase, strip punctuation, collapse whitespace. The basis of dedupe keys. */
export function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9+#./ -]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TITLE_NOISE =
  /\b(?:i{1,3}|iv|v|vi|[1-5])\b|\b(?:jr|sr|snr)\b|\((?:[^)]*)\)|\[[^\]]*\]|[–—-]\s*(?:remote|hybrid|onsite|us|usa|contract|full[- ]time|part[- ]time)\b/gi;

/**
 * Normalise a job title for dedupe and family matching: drop level numerals,
 * parenthetical location/comp noise, and punctuation. "Senior" is kept because
 * seniority is scored separately and matters for equivalence.
 */
export function normalizeTitle(title: string): string {
  const stripped = title.replace(TITLE_NOISE, ' ');
  return normalizeText(stripped).replace(/\s+/g, ' ').trim();
}

export function truncate(input: string, max: number): string {
  if (input.length <= max) return input;
  return `${input.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Split description text into sentence-ish units for evidence quoting. */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?;:])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function titleCase(input: string): string {
  return input
    .split(/\s+/)
    .map((w) => (w.length === 0 ? w : w[0]!.toUpperCase() + w.slice(1)))
    .join(' ');
}
