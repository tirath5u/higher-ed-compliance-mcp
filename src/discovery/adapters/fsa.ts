// FSA Partner Connect (fsapartners.ed.gov). FSA publishes no search API, so discovery uses
// its public sitemap (listed in robots.txt): every Knowledge Center page with its URL date and
// last-modified time. Retrieval reads the page itself and lists its attachments.
import type { Fetcher } from '../fetch.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit, SourceFamily, SourceType } from '../types.js';
import { htmlBlocks, pickPassages, sha256, termWords, decode } from '../text.js';
import { normalize } from '../../normalize.js';

const SITE = 'https://fsapartners.ed.gov';
const PUBLISHER = 'U.S. Department of Education, Federal Student Aid (FSA Partner Connect)';
const TTL_MS = 6 * 60 * 60 * 1000;

export const FSA_FAMILIES: Record<string, { prefixes: string[]; type: SourceType }> = {
  fsa_announcements: { prefixes: ['knowledge-center/library/electronic-announcements/'], type: 'electronic_announcement' },
  fsa_dear_colleague_letters: { prefixes: ['knowledge-center/library/dear-colleague-letters/'], type: 'dear_colleague_letter' },
  fsa_handbook: { prefixes: ['knowledge-center/fsa-handbook/'], type: 'handbook_guidance' },
  fsa_technical_references: { prefixes: ['knowledge-center/library/technical-specifications-schemas/'], type: 'technical_reference' },
  fsa_application_processing: { prefixes: ['knowledge-center/library/application-processing-information/', 'knowledge-center/library/guides-worksheets/'], type: 'technical_reference' },
};

export interface FsaEntry {
  path: string;
  family: SourceFamily;
  lastmod?: string;
  date?: string;
  award_year?: string;
  words: Set<string>;
}

let cache: { at: number; entries: FsaEntry[]; checkedAt: string } | undefined;

const ayFromPath = (p: string): string | undefined => {
  const h = p.match(/fsa-handbook\/(\d{4})-(\d{4})\//);
  if (h) return `${h[1]}-${h[2]!.slice(2)}`;
  const s = p.match(/(?:^|[-/])(\d{4})-(\d{2}|\d{4})(?=[-/]|$)/g)?.map((x) => x.replace(/^[-/]/, '')).find((x) => !/^\d{4}-\d{2}-\d{2}/.test(x));
  if (!s) return undefined;
  const [a, b] = s.split('-');
  return b!.length === 4 ? `${a}-${b!.slice(2)}` : `${a}-${b}`;
};

export function parseSitemap(xml: string): FsaEntry[] {
  const out: FsaEntry[] = [];
  for (const m of xml.matchAll(/<loc>https:\/\/fsapartners\.ed\.gov\/([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?/g)) {
    const path = decode(m[1]!);
    const fam = (Object.entries(FSA_FAMILIES).find(([, v]) => v.prefixes.some((p) => path.startsWith(p)))?.[0]) as SourceFamily | undefined;
    if (!fam) continue;
    const rest = path.replace(/^knowledge-center\/(library\/[^/]+|fsa-handbook)\//, '');
    const date = path.match(/\/(\d{4}-\d{2}-\d{2})\//)?.[1];
    out.push({ path, family: fam, lastmod: m[2]?.slice(0, 10), date, award_year: ayFromPath(rest.replace(/^\d{4}-\d{2}-\d{2}\//, '')), words: new Set(rest.split(/[-/]/).map((w) => w.replace(/(ies|es|s)$/, ''))) });
  }
  return out;
}

export async function loadIndex(fetcher: Fetcher): Promise<{ entries: FsaEntry[]; checkedAt: string }> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  const idx = (await fetcher(`${SITE}/sitemap.xml`, { accept: 'application/xml' })).body.toString('utf8');
  const pages = [...idx.matchAll(/<loc>(https:\/\/fsapartners\.ed\.gov\/sitemap\.xml\?page=\d+)<\/loc>/g)].map((m) => decode(m[1]!)).slice(0, 10);
  const entries: FsaEntry[] = [];
  for (const p of pages) entries.push(...parseSitemap((await fetcher(p, { accept: 'application/xml' })).body.toString('utf8')));
  cache = { at: Date.now(), entries, checkedAt: new Date().toISOString() };
  return cache;
}

const titleFromPath = (p: string) => p.split('/').pop()!.replace(/-/g, ' ');

export function rank(entries: FsaEntry[], family: SourceFamily, f: SearchFilters): FsaEntry[] {
  const words = termWords(f.terms);
  return entries
    .filter((e) => e.family === family)
    .filter((e) => !f.award_year || e.award_year === f.award_year)
    .filter((e) => !f.date_from || (e.date ?? e.lastmod ?? '') >= f.date_from)
    .filter((e) => !f.date_to || (e.date ?? e.lastmod ?? '') <= f.date_to)
    .map((e) => ({ e, s: words.filter((w) => e.words.has(w)).length }))
    .filter((x) => !words.length || x.s >= Math.max(1, Math.ceil(words.length / 2)))
    .sort((a, b) => b.s - a.s || (b.e.date ?? b.e.lastmod ?? '').localeCompare(a.e.date ?? a.e.lastmod ?? ''))
    .map((x) => x.e);
}

export function toHit(e: FsaEntry): SearchHit {
  return {
    source: e.family,
    ref: e.path,
    title: titleFromPath(e.path),
    publisher: PUBLISHER,
    official_url: `${SITE}/${e.path}`,
    source_type: FSA_FAMILIES[e.family]!.type,
    publication_date: e.date,
    revision: e.lastmod ? `page last modified ${e.lastmod}` : undefined,
    award_year: e.award_year,
    evidence_status: 'search_hit',
  };
}

/** An award year named in the terms ("2026-27 isir") filters like award_year does. */
export function impliedAwardYear(f: SearchFilters): string | undefined {
  if (f.award_year) return f.award_year;
  for (const t of f.terms) {
    const m = t.match(/(?:^|\s)(20\d{2})-(\d{2}|20\d{2})(?:\s|$)/);
    if (m) return `${m[1]}-${m[2]!.slice(-2)}`;
  }
  return undefined;
}

export async function search(family: SourceFamily, f: SearchFilters, fetcher: Fetcher): Promise<{ hits: SearchHit[]; notes: string[] }> {
  const { entries } = await loadIndex(fetcher);
  const ay = impliedAwardYear(f);
  const terms = f.terms.map((t) => t.replace(/(?:^|\s)20\d{2}-(?:\d{2}|20\d{2})(?=\s|$)/g, ' ').trim()).filter(Boolean);
  const hits = rank(entries, family, { ...f, terms, award_year: ay }).slice(0, f.limit).map(toHit);
  if (hits.length || !ay) return { hits, notes: [] };
  // Nothing for the requested award year: show the nearest other editions, clearly labeled.
  const other = rank(entries, family, { ...f, terms, award_year: undefined }).slice(0, f.limit).map(toHit);
  return {
    hits: other,
    notes: other.length
      ? [`No ${family} posting matched for award year ${ay}. The results are from other award years (see award_year on each); do not apply them to ${ay} without checking.`]
      : [],
  };
}

export async function get(family: SourceFamily, ref: string, o: GetOptions, fetcher: Fetcher): Promise<RetrievedDoc> {
  const { entries } = await loadIndex(fetcher);
  const e = entries.find((x) => x.path === ref && x.family === family);
  if (!e) throw new Error('ref is not a page in this FSA source family. Use a ref returned by search_public_sources.');
  const doc = await fetcher(`${SITE}/${e.path}`, { accept: 'text/html' });
  const html = doc.body.toString('utf8');
  const title = normalize(decode(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]?.replace(/<[^>]+>/g, '') ?? titleFromPath(e.path)));
  const blocks = htmlBlocks(html, /<main[\s\S]*?<\/main>/i);
  const passages = pickPassages(blocks, o.terms, o.max_passages, (b, i) => `${b.heading ? `${b.heading}, ` : ''}paragraph ${i + 1}`);
  const attachments = [...html.matchAll(/<a[^>]+href="((?:https:\/\/fsapartners\.ed\.gov)?\/sites\/default\/files\/[^"]+\.(pdf|xlsx|xls|docx|doc|zip|xsd|txt|csv))"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    title: normalize(decode(m[3]!.replace(/<[^>]+>/g, ''))) || m[1]!.split('/').pop()!,
    official_url: m[1]!.startsWith('http') ? m[1]! : `${SITE}${m[1]}`,
    format: m[2]!.toLowerCase(),
    passages_available: false,
  }));
  const seen = new Set<string>();
  const uniq = attachments.filter((a) => (seen.has(a.official_url) ? false : (seen.add(a.official_url), true)));
  const notes: string[] = [];
  if (uniq.some((a) => a.format === 'pdf')) notes.push('Attached PDFs are listed but not read live. Passages from them are available only for documents in the bundled snapshot index.');
  return {
    source: family,
    ref: e.path,
    title,
    publisher: PUBLISHER,
    official_url: `${SITE}/${e.path}`,
    source_type: FSA_FAMILIES[family]!.type,
    publication_date: e.date,
    revision: e.lastmod ? `page last modified ${e.lastmod}` : undefined,
    award_year: e.award_year,
    retrieved_at: doc.retrievedAt,
    content_sha256: sha256(doc.body),
    evidence_status: passages.length ? 'retrieved' : 'retrieved_no_matching_passage',
    passages,
    related: [],
    attachments: uniq.slice(0, 40),
    notes,
  };
}

export const __resetCache = () => {
  cache = undefined;
};
