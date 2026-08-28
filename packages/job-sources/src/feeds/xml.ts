/**
 * A minimal XML reader for job feeds.
 *
 * JobOS ships no XML library. Feed documents are small, shallow, and
 * well-formed in practice, and the alternative is a dependency that parses
 * arbitrary untrusted XML — a much larger attack surface than a reader that
 * only understands elements, text, and CDATA.
 *
 * Deliberately not supported: DTDs, entity declarations, and external entities.
 * That is not a limitation, it is the point — XXE is the classic XML
 * vulnerability, and a parser that cannot resolve entities cannot be tricked
 * into reading a local file.
 */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

/** Placeholder delimiter for lifted CDATA. NUL is invalid in XML, so it is
 * unforgeable by a feed. */
const CDATA_MARK = '\u0000';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 ? safeChar(code) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 ? safeChar(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

function safeChar(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

/**
 * Elements that never contain children and should not open a scope.
 *
 * These guard against unclosed HTML tags leaking out of a description that a
 * feed failed to escape. `link` is deliberately absent: it is void in HTML but
 * an ordinary text element in RSS (`<link>https://…</link>`), and treating it
 * as void silently drops every RSS item's URL. Atom's self-closing
 * `<link href="…"/>` is handled by the self-closing branch instead.
 */
const VOID_ELEMENTS = new Set(['br', 'hr', 'img', 'meta', 'input']);

/**
 * Parse an XML document into a node tree.
 *
 * Returns null rather than throwing on malformed input: a broken feed is a
 * source failure to record, not an exception to unwind a whole scan with.
 */
export function parseXml(input: string): XmlNode | null {
  if (!input) return null;

  // Strip anything that could carry an entity declaration or executable
  // content before tokenising.
  let xml = input
    .replace(/<\?xml[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '');

  // CDATA is lifted out before tokenising so its contents are never parsed as
  // markup, then put back verbatim. The delimiter is NUL, which cannot legally
  // appear in an XML document, so a feed cannot forge a placeholder.
  const cdata: string[] = [];
  xml = xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, content: string) => {
    cdata.push(content);
    return `${CDATA_MARK}${cdata.length - 1}${CDATA_MARK}`;
  });

  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];

  const tagRe = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  // Bound the work so a pathological document cannot spin forever.
  let guard = 0;

  while ((match = tagRe.exec(xml)) !== null && guard++ < 500_000) {
    const [full, closing, rawName, rawAttrs, selfClosing] = match;
    const parent = stack[stack.length - 1]!;

    const between = xml.slice(lastIndex, match.index);
    if (between) parent.text += restoreCdata(between, cdata);
    lastIndex = match.index + full.length;

    // Namespace prefixes carry no meaning for these feeds.
    const name = rawName!.toLowerCase().replace(/^[\w-]+:/, '');

    if (closing) {
      // Unwind to the matching open tag; tolerate a stray close.
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.name === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const node: XmlNode = {
      name,
      attrs: parseAttrs(rawAttrs ?? '', cdata),
      children: [],
      text: '',
    };
    parent.children.push(node);
    if (!selfClosing && !VOID_ELEMENTS.has(name)) stack.push(node);
  }

  const tail = xml.slice(lastIndex);
  if (tail) stack[stack.length - 1]!.text += restoreCdata(tail, cdata);

  return root.children.length > 0 ? root : null;
}

/**
 * Put CDATA content back where its placeholder sits.
 *
 * Split rather than a regex: the delimiter is a control character, and matching
 * one in a pattern is exactly the construct `no-control-regex` exists to
 * prevent. Splitting on the mark yields alternating text and index segments.
 */
function restoreCdata(text: string, cdata: string[]): string {
  if (!text.includes(CDATA_MARK)) return decodeEntities(text);

  const segments = text.split(CDATA_MARK);
  let restored = '';
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!;
    if (i % 2 === 0) {
      // Literal text between placeholders; entities in it still need decoding.
      restored += decodeEntities(segment);
      continue;
    }
    // An index segment. Anything else means the marks were unbalanced, so the
    // segment is treated as literal text rather than silently dropped.
    const index = /^\d+$/.test(segment) ? Number.parseInt(segment, 10) : -1;
    restored += index >= 0 && index < cdata.length ? cdata[index]! : decodeEntities(segment);
  }
  return restored;
}

function parseAttrs(raw: string, cdata: string[]): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const key = match[1]!.toLowerCase().replace(/^[\w-]+:/, '');
    attrs[key] = restoreCdata(match[2] ?? match[3] ?? '', cdata);
  }
  return attrs;
}

/** Depth-first search for the first descendant with the given tag name. */
export function findChild(node: XmlNode, name: string): XmlNode | null {
  for (const child of node.children) {
    if (child.name === name) return child;
  }
  for (const child of node.children) {
    const found = findChild(child, name);
    if (found) return found;
  }
  return null;
}

/** Direct children with the given tag name. */
export function childrenNamed(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => c.name === name);
}

/** All descendants with the given tag name, at any depth. */
export function findAll(node: XmlNode, name: string): XmlNode[] {
  const out: XmlNode[] = [];
  const walk = (current: XmlNode): void => {
    for (const child of current.children) {
      if (child.name === name) out.push(child);
      walk(child);
    }
  };
  walk(node);
  return out;
}

/** Trimmed text of the first matching descendant, or null. */
export function textOf(node: XmlNode, name: string): string | null {
  const found = findChild(node, name);
  if (!found) return null;
  const text = found.text.trim();
  return text.length > 0 ? text : null;
}
