// Turns official HTML and text into blocks with a heading path, and picks the passages that
// match the validated research terms. Page content is evidence only: nothing in it is followed.
import { createHash } from 'node:crypto';
import { normalize } from '../normalize.js';
import type { Passage } from './types.js';

export interface Block {
  heading: string;
  text: string;
  anchor?: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', sect: 'Sec.', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', hellip: '...' };
export function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/§/g, 'Sec.');
}

export const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** Splits HTML into heading-scoped blocks. Scripts, styles, navigation and forms are dropped. */
export function htmlBlocks(html: string, scope?: RegExp): Block[] {
  let s = html;
  if (scope) {
    const m = s.match(scope);
    if (m) s = m[0];
  }
  s = s.replace(/<(script|style|noscript|nav|form|header|footer|svg|button)[\s\S]*?<\/\1>/gi, ' ');
  const blocks: Block[] = [];
  const heads: string[] = [];
  const re = /<(h[1-6])([^>]*)>([\s\S]*?)<\/\1>|<(p|li|td|th|dd|dt|pre|blockquote)([^>]*)>([\s\S]*?)<\/\4>/gi;
  let m: RegExpExecArray | null;
  let lastAnchor: string | undefined;
  while ((m = re.exec(s))) {
    if (m[1]) {
      const cls = (m[2] ?? '').match(/role-hd(\d)/);
      const level = cls ? Math.min(6, 3 + Number(cls[1])) : Number(m[1][1]);
      const text = normalize(decode(m[3]!.replace(/<[^>]+>/g, ' ')));
      if (!text) continue;
      heads.length = Math.max(0, level - 1);
      heads[level - 1] = text;
      const id = (m[2] ?? '').match(/id="([^"]+)"/)?.[1] ?? m[3]!.match(/<a name="([^"]+)"/)?.[1];
      lastAnchor = id ?? lastAnchor;
    } else {
      const text = normalize(decode(m[6]!.replace(/<[^>]+>/g, ' ')));
      if (text.length < 3) continue;
      blocks.push({ heading: heads.filter(Boolean).join(' > '), text, anchor: lastAnchor });
    }
  }
  return blocks;
}

const stem = (w: string) => w.replace(/(ies|es|s)$/, '');
export function termWords(terms: string[]): string[] {
  const stop = new Set(['a', 'an', 'and', 'or', 'of', 'for', 'the', 'in', 'to', 'vs', 'versus', 'on', 'by', 'with', 'from', 'at']);
  return [...new Set(terms.flatMap((t) => t.split(' ')).filter((w) => !stop.has(w)).map(stem))];
}

/** Scores a text against term words: each matching word counts; an exact phrase match counts more. */
export function score(text: string, terms: string[]): number {
  const lower = text.toLowerCase();
  const words = lower.split(/[^a-z0-9.\-()]+/).map((w) => stem(w.replace(/\.+$/, '')));
  const set = new Set(words);
  let s = 0;
  for (const w of termWords(terms)) {
    if (!(set.has(w) || (w.length > 3 && lower.includes(w)))) continue;
    const extra = Math.min(2, words.filter((x) => x === w).length - 1);
    s += 1 + Math.max(0, extra) * 0.25;
  }
  for (const t of terms) if (t.includes(' ') && phrase(t).test(lower)) s += 2;
  return s;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A whole-phrase match: "box 1" matches "box 1." but not "box 10". */
const phrase = (t: string) => new RegExp(`(^|[^a-z0-9])${esc(t)}(?![a-z0-9])`);

/** Numbers named in the terms ("edit 150" gives 150), without leading zeros. */
export function termNumbers(terms: string[]): Set<string> {
  return new Set(terms.flatMap((t) => t.split(' ')).filter((w) => /^\d{1,4}[a-z]?$/.test(w)).map((w) => w.replace(/^0+(?=\d)/, '')));
}

/** Picks the best blocks for the terms, best first (ties in document order), trimmed to a
 *  readable excerpt. bonus adds source-specific weight, such as a table row's entry number. */
export function pickPassages(blocks: Block[], terms: string[], max: number, pinpoint: (b: Block, i: number) => string, bonus?: (b: Block) => number): Passage[] {
  // Tables of contents (dot leaders, page-number runs) are navigation, not evidence.
  const REPL = String.fromCharCode(0xfffd);
  const toc = (t: string) => /(\.\s?){6,}/.test(t) || t.split(REPL).length > 11;
  // A match in the block's own (innermost) heading counts extra: that section is about the term.
  const own = (h: string) => h.split(' > ').slice(-1)[0] ?? '';
  const scored = blocks.map((b, i) => ({ b, i, s: toc(b.text) ? 0 : terms.length ? score(`${b.heading} ${b.text}`, terms) + score(own(b.heading), terms) + (bonus?.(b) ?? 0) : i === 0 ? 1 : 0 }));
  const need = terms.length ? Math.max(1, Math.ceil(termWords(terms).length / 2)) : 1;
  let pool = scored.filter((x) => x.s >= need);
  // A number in the terms (box 1, edit 150) is what the question is about: when some blocks
  // carry that number as a whole token, keep only those.
  const nums = [...termNumbers(terms)];
  if (nums.length) {
    const has = (x: (typeof pool)[number]) => nums.some((n) => new RegExp(`(^|[^a-z0-9.\\-/])0*${n}(?![a-z0-9\\-/]|\\.\\d)`, 'i').test(`${own(x.b.heading)} ${x.b.text}`));
    const withNum = pool.filter(has);
    if (withNum.length) pool = withNum;
  }
  const top = pool.sort((a, b) => b.s - a.s || a.i - b.i).slice(0, max);
  return top.map(({ b, i }) => ({ pinpoint: pinpoint(b, i), excerpt: b.text.length > 900 ? b.text.slice(0, 900) + ' [...]' : b.text }));
}
