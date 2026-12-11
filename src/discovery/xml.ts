// A small strict XML parser for official XML responses (eCFR). It builds a tree from well-formed
// markup only: tags must nest and close, attribute values must be quoted (single or double) and
// may not contain '<', and a DOCTYPE (with its entity definitions) is refused. Anything else throws.
// Text outside the top-level elements is kept as text nodes, so a fragment with several top-level
// elements parses; the caller decides which element to use.

export type XmlNode = XmlElement | string;
export interface XmlElement {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

const NAME = /^[A-Za-z_][\w.\-:]*/;
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const MAX_DEPTH = 256;

export class XmlError extends Error {}

/** Decodes the five predefined entities and numeric references; other named entities are kept as written. */
function unescape(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

export function parseXml(src: string): XmlNode[] {
  const root: XmlElement = { tag: '', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  let i = 0;
  const fail = (why: string): never => {
    throw new XmlError(why);
  };
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      stack.at(-1)!.children.push(unescape(src.slice(i)));
      break;
    }
    if (lt > i) stack.at(-1)!.children.push(unescape(src.slice(i, lt)));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      if (end === -1) fail('unclosed comment');
      i = end + 3;
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      if (end === -1) fail('unclosed CDATA');
      stack.at(-1)!.children.push(src.slice(lt + 9, end));
      i = end + 3;
    } else if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      if (end === -1) fail('unclosed processing instruction');
      i = end + 2;
    } else if (src.startsWith('<!', lt)) {
      fail('declarations are not accepted');
    } else if (src.startsWith('</', lt)) {
      const m = src.slice(lt + 2).match(/^([A-Za-z_][\w.\-:]*)\s*>/);
      if (!m) fail('malformed end tag');
      const open = stack.pop();
      if (!open || open === root || open.tag !== m![1]) fail('mismatched end tag');
      i = lt + 2 + m![0].length;
    } else {
      let j = lt + 1;
      const name = src.slice(j).match(NAME)?.[0];
      if (!name) fail('malformed start tag');
      j += name!.length;
      const attrs: Record<string, string> = {};
      for (;;) {
        const ws = src.slice(j).match(/^\s*/)![0].length;
        j += ws;
        if (src[j] === '>' || src.startsWith('/>', j)) break;
        if (!ws) fail('attributes must be separated by white space');
        const an = src.slice(j).match(NAME)?.[0];
        if (!an) fail('malformed attribute');
        j += an!.length;
        const eq = src.slice(j).match(/^\s*=\s*/);
        if (!eq) fail('attribute without a value');
        j += eq![0].length;
        const q = src[j];
        if (q !== '"' && q !== "'") fail('unquoted attribute value');
        const end = src.indexOf(q!, j + 1);
        if (end === -1) fail('unclosed attribute value');
        const raw = src.slice(j + 1, end);
        if (raw.includes('<')) fail('markup inside an attribute value');
        // Duplicates are refused in any letter case: attribute lookups ignore case, so two
        // spellings of one name would leave its value ambiguous.
        if (Object.keys(attrs).some((a) => a.toLowerCase() === an!.toLowerCase())) fail('duplicate attribute');
        attrs[an!] = unescape(raw);
        j = end + 1;
      }
      const el: XmlElement = { tag: name!, attrs, children: [] };
      stack.at(-1)!.children.push(el);
      if (src.startsWith('/>', j)) i = j + 2;
      else {
        if (stack.length > MAX_DEPTH) fail('nesting too deep');
        stack.push(el);
        i = j + 1;
      }
    }
  }
  if (stack.length !== 1) fail('unclosed element');
  return root.children;
}

/** Every element in document order, the given nodes included. */
export function* elements(nodes: XmlNode[]): Generator<XmlElement> {
  for (const n of nodes) {
    if (typeof n === 'string') continue;
    yield n;
    yield* elements(n.children);
  }
}

/** The text content of a node, markup removed. */
export function textOf(n: XmlNode): string {
  return typeof n === 'string' ? n : n.children.map(textOf).join('');
}

/** An attribute value by name, case ignored. */
export function attr(el: XmlElement, name: string): string | undefined {
  const ks = Object.keys(el.attrs).filter((a) => a.toLowerCase() === name.toLowerCase());
  if (ks.length > 1) throw new XmlError(`ambiguous attribute ${name}`);
  return ks.length ? el.attrs[ks[0]!] : undefined;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Re-serializes a node with attributes dropped and text escaped, so downstream readers see only
 *  plain tags and the text that the parser accepted. */
export function canonical(n: XmlNode): string {
  return typeof n === 'string' ? esc(n) : `<${n.tag}>${n.children.map(canonical).join('')}</${n.tag}>`;
}
