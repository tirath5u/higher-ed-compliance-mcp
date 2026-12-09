// The PDF index: page text of official FSA PDF volumes (COD Technical Reference, FAFSA
// Specifications Guide) built offline by scripts/build-pdf-index.mjs and shipped as text with
// the official PDF's SHA-256. Table rows (an edit, a reject code, a comment code) become their
// own passages, so "reject edit 150" retrieves the row for edit 150 with its PDF page.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pkgPath } from '../../paths.js';
import { normalize } from '../../normalize.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit, SourceFamily, SourceType } from '../types.js';
import { pickPassages, score, termNumbers, type Block } from '../text.js';

const PUBLISHER = 'U.S. Department of Education, Federal Student Aid (FSA Partner Connect)';
export const INDEX_REF = /^index\/[a-z0-9-]{3,40}$/;
const TABLE_TITLE = new RegExp(`^Table \\d+[-${String.fromCharCode(0x2013)}]\\d+[:.]`);

interface RegDoc {
  id: string;
  family: SourceFamily;
  title: string;
  short: string;
  url: string;
  posting: string;
  award_year: string;
  source_type: SourceType;
  covers: string;
  headings?: { match: string; label: string }[];
}
interface ManDoc {
  id: string;
  url: string;
  pdf_sha256: string;
  pdf_bytes: number;
  pages: number;
  text_file: string;
  text_sha256: string;
  retrieved: string;
  extractor: string;
}
export interface IndexDoc extends RegDoc, Omit<ManDoc, 'id' | 'url'> {
  verified: boolean;
  problem?: string;
  rows: Row[];
}
export interface Row extends Block {
  page: number;
  printed?: string;
  code?: string;
  pin: string;
}

let cache: Map<string, IndexDoc> | undefined;

function printedPage(lines: string[]): string | undefined {
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 8); i--) {
    const l = lines[i]!.trim();
    const m = l.match(/(\d{1,4}) of \d{1,4}$/) ?? l.match(/Guide\s+(\d{1,4}|[ivxlc]{1,6})$/);
    if (m) return m[1];
  }
  return undefined;
}

const isHeading = (line: string, next: string | undefined): boolean => {
  const t = line.trim();
  if (TABLE_TITLE.test(t)) return true;
  if (line.length - line.trimStart().length > 2 || t.length < 4 || t.length > 90) return false;
  if (/[.,;:]$/.test(t) || /^\d/.test(t) || /\s{3,}/.test(t)) return false;
  const words = t.split(' ');
  if (words.length > 10) return false;
  const caps = words.filter((w) => /^[A-Z(]/.test(w)).length;
  return caps / words.length >= 0.6 && (next === undefined || next.trim() === '');
};

/** A column-header row ("Reject Code Reason Resolution"): navigation, not evidence. */
const headerRow = (text: string) => {
  const words = text.split(' ');
  return text.length < 160 && words.filter((w) => /^[A-Z]/.test(w)).length / words.length >= 0.8;
};

/** Rows and paragraphs of one document. Running headers and footers are dropped. */
export function rowsOf(doc: { short: string; headings?: { match: string; label: string }[] }, pages: string[]): Row[] {
  const rules = (doc.headings ?? []).map((h) => ({ re: new RegExp(h.match), label: h.label }));
  const freq = new Map<string, number>();
  for (const p of pages) for (const l of new Set(p.split('\n').map((x) => x.trim()).filter(Boolean))) freq.set(l, (freq.get(l) ?? 0) + 1);
  const boiler = (t: string) => (freq.get(t) ?? 0) >= Math.max(3, pages.length * 0.25) || /^\d{1,4} of \d{1,4}$/.test(t);
  const out: Row[] = [];
  let heading = '';
  pages.forEach((page, pi) => {
    const all = page.split('\n');
    const printed = printedPage(all);
    const lines = all.filter((l) => !boiler(l.trim()));
    let cur: { code?: string; lines: string[] } | undefined;
    const flush = () => {
      if (!cur) return;
      const text = normalize(cur.lines.join(' '));
      if (text.length >= 20 && !(!cur.code && headerRow(text))) out.push({ heading, text, page: pi + 1, printed, code: cur.code, pin: `${doc.short}, PDF page ${pi + 1}${printed ? ` (printed page ${printed})` : ''}${heading ? `, ${heading}` : ''}${cur.code ? `, entry ${cur.code}` : ''}` });
      cur = undefined;
    };
    lines.forEach((line, li) => {
      const t = line.trim();
      if (!t) {
        if (cur && !cur.code) flush();
        return;
      }
      const rule = rules.find((r) => r.re.test(t));
      if (rule) {
        flush();
        heading = rule.label;
        return;
      }
      if (isHeading(line, lines[li + 1])) {
        flush();
        heading = t.replace(/\s+\(Continued\)$/i, '');
        return;
      }
      const code = line.match(/^\s{0,4}(\d{1,4}[A-Z]?)\s+(?=[A-Za-z(])/)?.[1];
      if (code) {
        flush();
        cur = { code, lines: [line] };
        return;
      }
      if (!cur) cur = { lines: [] };
      cur.lines.push(line);
      if (cur.lines.join(' ').length > 3000) flush();
    });
    flush();
  });
  return out;
}

export function loadIndex(): Map<string, IndexDoc> {
  if (cache) return cache;
  const reg = JSON.parse(readFileSync(pkgPath('sources', 'index', 'registry.json'), 'utf8')) as { documents: RegDoc[] };
  const man = JSON.parse(readFileSync(pkgPath('sources', 'index', 'manifest.json'), 'utf8')) as { documents: ManDoc[] };
  const map = new Map<string, IndexDoc>();
  for (const r of reg.documents) {
    const m = man.documents.find((x) => x.id === r.id);
    if (!m) {
      map.set(r.id, { ...r, pdf_sha256: '', pdf_bytes: 0, pages: 0, text_file: '', text_sha256: '', retrieved: '', extractor: '', verified: false, problem: 'not built', rows: [] });
      continue;
    }
    let verified = true;
    let problem: string | undefined;
    let rows: Row[] = [];
    try {
      const text = readFileSync(pkgPath('sources', 'index', 'text', m.text_file), 'utf8');
      if (createHash('sha256').update(text).digest('hex') !== m.text_sha256) {
        verified = false;
        problem = 'indexed text hash does not match the manifest';
      } else rows = rowsOf(r, text.replace(/\n$/, '').split('\f'));
    } catch {
      verified = false;
      problem = 'indexed text unreadable';
    }
    map.set(r.id, { ...r, ...m, id: r.id, url: r.url, verified, problem, rows });
  }
  cache = map;
  return map;
}

/** Extra weight for a table row whose entry number is a number in the terms (edit 150, reject 23). */
const codeBonus = (terms: string[]) => {
  const nums = termNumbers(terms);
  return (b: Block) => {
    const c = (b as Row).code;
    return c && nums.has(c.replace(/^0+(?=\d)/, '').toLowerCase()) ? 6 : 0;
  };
};

const revisionOf = (d: IndexDoc) => `official PDF SHA-256 ${d.pdf_sha256.slice(0, 16)}, indexed ${d.retrieved}`;

export function search(family: SourceFamily, f: SearchFilters, ay: string | undefined, terms: string[]): SearchHit[] {
  const bonus = codeBonus(terms);
  const hits: (SearchHit & { s: number })[] = [];
  for (const d of loadIndex().values()) {
    if (d.family !== family || !d.verified) continue;
    if (ay && d.award_year !== ay) continue;
    let best: { r: Row; s: number } | undefined;
    for (const r of d.rows) {
      const s = terms.length ? score(`${r.heading} ${r.text}`, terms) + score(r.heading, terms) + bonus(r) : 0;
      if (!best || s > best.s) best = { r, s };
    }
    const s = terms.length ? (best?.s ?? 0) + score(`${d.title} ${d.covers}`, terms) : 1;
    if (terms.length && s < 2) continue;
    hits.push({
      s,
      source: family,
      ref: `index/${d.id}`,
      title: d.title,
      publisher: PUBLISHER,
      official_url: d.url,
      source_type: d.source_type,
      award_year: d.award_year,
      revision: revisionOf(d),
      snippet: best && terms.length ? `${best.r.pin}: ${best.r.text.slice(0, 300)}` : d.covers,
      evidence_status: 'search_hit',
    });
  }
  return hits.sort((a, b) => b.s - a.s).slice(0, f.limit).map(({ s: _s, ...h }) => h);
}

export function get(family: SourceFamily, ref: string, o: GetOptions): RetrievedDoc | undefined {
  const d = loadIndex().get(ref.replace(/^index\//, ''));
  if (!d || d.family !== family) return undefined;
  const notes = [`Page text indexed ${d.retrieved} from the official PDF (SHA-256 ${d.pdf_sha256}) with ${d.extractor}. Table columns are flattened into one line per row; check the official PDF page before quoting a table cell.`];
  if (!d.verified) notes.push(`The indexed text failed its check (${d.problem}). Do not cite it.`);
  const passages = d.verified ? pickPassages(d.rows, o.terms, o.max_passages, (b) => (b as Row).pin, codeBonus(o.terms)) : [];
  return {
    source: family,
    ref: `index/${d.id}`,
    title: d.title,
    publisher: PUBLISHER,
    official_url: d.url,
    source_type: d.source_type,
    award_year: d.award_year,
    revision: revisionOf(d),
    retrieved_at: `${d.retrieved}T00:00:00Z`,
    content_sha256: d.text_sha256,
    evidence_status: passages.length ? 'retrieved' : 'retrieved_no_matching_passage',
    passages,
    related: [{ relation: 'posted_on', source: family, ref: d.posting, title: 'Knowledge Center posting' }],
    attachments: [],
    notes,
  };
}

/** Index ref for an attachment URL, when that PDF is indexed. */
export const refForUrl = (url: string): string | undefined => {
  for (const d of loadIndex().values()) if (d.url === url && d.verified) return `index/${d.id}`;
  return undefined;
};

export const describeIndex = () =>
  [...loadIndex().values()].map((d) => ({ ref: `index/${d.id}`, family: d.family, title: d.title, award_year: d.award_year, pages: d.pages, pdf_sha256: d.pdf_sha256, indexed: d.retrieved, verified: d.verified, covers: d.covers }));

export const __resetIndex = () => {
  cache = undefined;
};
