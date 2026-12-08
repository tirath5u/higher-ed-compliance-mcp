import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pkgPath } from './paths.js';
import { normalize, normalizeWithMap } from './normalize.js';

export interface SourceMeta {
  id: string;
  title: string;
  publisher: string;
  url: string;
  revision: string;
  published: string;
  authority_type: string;
  format: 'pdf' | 'html' | 'xml';
  file: string;
  sha256: string;
  bytes: number;
  retrieved: string;
  extractor: string;
  text_file: string;
  text_sha256: string;
  anchors?: { label: string; text: string }[];
}

export interface LoadedSource {
  meta: SourceMeta;
  /** True only when the snapshot and its text both match the manifest hashes. */
  verified: boolean;
  problem?: string;
  /** Normalized text per page (PDF) or a single entry (other formats). */
  pages: string[];
  /** Raw line-preserving text for XML sources, used for line pinpoints. */
  rawLines?: string[];
  /** XML sources: the raw text and, per normalized character, its raw offset. */
  raw?: string;
  rawMap?: number[];
}

export interface QuoteLocation {
  found: boolean;
  /** Why a quote was not located: not present, or present more than once without an occurrence. */
  reason?: string;
  /** Label of the last section anchor that precedes the quote in the source body. */
  section?: string;
  page?: number;
  printed_page?: string;
  line?: number;
  line_end?: number;
  /** XML: path of the element the quote starts in, e.g. xsd:complexType[@name='X']/xsd:sequence/xsd:element[@name='Y']. */
  element_path?: string;
  /** Which occurrence of the normalized quote this is, and how many there are. */
  occurrence?: number;
  occurrences?: number;
  /** The exact characters of the hashed source text at that occurrence. */
  excerpt?: string;
}

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');

let cache: Map<string, LoadedSource> | undefined;

export function loadSources(): Map<string, LoadedSource> {
  if (cache) return cache;
  const manifest = JSON.parse(readFileSync(pkgPath('sources', 'manifest.json'), 'utf8')) as { sources: SourceMeta[] };
  const map = new Map<string, LoadedSource>();
  for (const meta of manifest.sources) {
    let verified = true;
    let problem: string | undefined;
    let pages: string[] = [];
    let rawLines: string[] | undefined;
    let raw: string | undefined;
    let rawMap: number[] | undefined;
    try {
      const snap = readFileSync(pkgPath('sources', 'snapshots', meta.file));
      if (sha(snap) !== meta.sha256) {
        verified = false;
        problem = 'snapshot hash does not match manifest';
      }
      const text = readFileSync(pkgPath('sources', 'text', meta.text_file), 'utf8');
      if (sha(text) !== meta.text_sha256) {
        verified = false;
        problem = problem ?? 'extracted text hash does not match manifest';
      }
      if (meta.format === 'pdf') {
        pages = text.split('\f');
      } else if (meta.format === 'xml' && meta.extractor === 'verbatim-lf') {
        rawLines = text.split('\n');
        const nm = normalizeWithMap(text);
        pages = [nm.text];
        raw = text;
        rawMap = nm.map;
      } else {
        pages = [text];
      }
    } catch (e) {
      verified = false;
      problem = `source file unreadable: ${(e as Error).message.split('\n')[0]}`;
    }
    map.set(meta.id, { meta, verified, problem, pages, rawLines, raw, rawMap });
  }
  cache = map;
  return map;
}

/** Test hook: drop the cache so a test can load a tampered copy. */
export function resetSourceCache(): void {
  cache = undefined;
}

/**
 * Locates one exact occurrence of a quote. A quote that occurs more than once
 * must name its occurrence (1-based); otherwise it is reported as ambiguous.
 * When declaredSection is given (needed where a PDF prints two columns side by
 * side), it is used only if that anchor's body heading occurs before the quote.
 */
export function locateQuote(src: LoadedSource, quote: string, declaredSection?: string, occurrence?: number): QuoteLocation {
  const q = normalize(quote);
  if (!q) return { found: false, reason: 'empty quote' };
  const full = src.pages.join('\f');
  const hits: number[] = [];
  for (let at = full.indexOf(q); at >= 0; at = full.indexOf(q, at + 1)) hits.push(at);
  if (!hits.length) return { found: false, reason: 'quote not found in the hashed source text' };
  if (occurrence !== undefined && (occurrence < 1 || occurrence > hits.length)) return { found: false, reason: `occurrence ${occurrence} requested, ${hits.length} found` };
  if (occurrence === undefined && hits.length > 1) return { found: false, reason: `quote is ambiguous: ${hits.length} occurrences and no occurrence given` };
  const idx = (occurrence ?? 1) - 1;
  const pos = hits[idx]!;
  let pageIdx = 0;
  let pageStart = 0;
  for (let p = 0; p < src.pages.length; p++) {
    const len = (src.pages[p] ?? '').length;
    if (pos < pageStart + len + 1) { pageIdx = p; break; }
    pageStart += len + 1;
  }
  const page = src.pages[pageIdx] ?? '';
  const loc: QuoteLocation = { found: true, occurrence: idx + 1, occurrences: hits.length };
  if (declaredSection) {
    if (!anchorPrecedes(src, declaredSection, pageIdx, pos - pageStart)) return { found: false, reason: `declared section ${declaredSection} does not precede the quote` };
    loc.section = declaredSection;
  } else {
    const section = sectionAt(src, pageIdx, pos - pageStart);
    if (section) loc.section = section;
  }
  if (src.meta.format === 'pdf') {
    loc.page = pageIdx + 1;
    const printed = page.match(/(\d+) Publication \d+\s*$/);
    if (printed) loc.printed_page = printed[1];
  }
  if (src.raw && src.rawMap) {
    // Map the normalized match back to the exact raw characters and their lines.
    const rawStart = src.rawMap[pos]!;
    const rawEnd = src.rawMap[pos + q.length - 1]! + 1;
    loc.excerpt = src.raw.slice(rawStart, rawEnd);
    loc.line = src.raw.slice(0, rawStart).split('\n').length;
    loc.line_end = loc.line + (loc.excerpt.match(/\n/g)?.length ?? 0);
    loc.element_path = elementPath(src.raw, rawStart);
  } else {
    loc.excerpt = full.slice(pos, pos + q.length);
  }
  return loc;
}

/** Ancestor path of the element whose tag starts at (or encloses) offset, named by @name where present. */
export function elementPath(xml: string, offset: number): string {
  const stack: string[] = [];
  const re = /<(\/?)([A-Za-z_][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const label = (name: string, attrs: string) => {
    const n = attrs.match(/\bname="([^"]*)"/);
    return n ? `${name}[@name='${n[1]}']` : name;
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && m.index < offset) {
    const [, close, name, attrs, selfClose] = m;
    if (close) stack.pop();
    else if (!selfClose) stack.push(label(name!, attrs ?? ''));
  }
  // The element the quote starts with, when the quote starts at a tag.
  re.lastIndex = offset;
  const first = re.exec(xml);
  if (first && first.index === offset && !first[1]) stack.push(label(first[2]!, first[3] ?? ''));
  return stack.join('/');
}

/** Finds the anchor whose last occurrence before (page, offset) is closest to it. */
function sectionAt(src: LoadedSource, pageIdx: number, offset: number): string | undefined {
  const anchors = src.meta.anchors ?? [];
  if (!anchors.length) return undefined;
  let prefix = 0;
  for (let p = 0; p < pageIdx; p++) prefix += (src.pages[p] ?? '').length + 1;
  const pos = prefix + offset;
  const full = src.pages.join('\f');
  let best: { label: string; at: number } | undefined;
  for (const a of anchors) {
    const needle = normalize(a.text);
    let at = full.lastIndexOf(needle, pos);
    if (at >= 0 && at + needle.length > pos) at = full.lastIndexOf(needle, pos - 1);
    if (at >= 0 && (!best || at > best.at)) best = { label: a.label, at };
  }
  return best?.label;
}

function anchorPrecedes(src: LoadedSource, label: string, pageIdx: number, offset: number): boolean {
  const a = (src.meta.anchors ?? []).find((x) => x.label === label);
  if (!a) return false;
  let prefix = 0;
  for (let p = 0; p < pageIdx; p++) prefix += (src.pages[p] ?? '').length + 1;
  const full = src.pages.join('\f');
  const needle = normalize(a.text);
  const pos = prefix + offset;
  const occurrences: number[] = [];
  for (let at = full.indexOf(needle); at >= 0; at = full.indexOf(needle, at + 1)) occurrences.push(at);
  // A heading that appears more than once also appears in the table of contents:
  // only a later (body) occurrence before the quote counts.
  const body = occurrences.length > 1 ? occurrences.slice(1) : occurrences;
  return body.some((at) => at < pos);
}
