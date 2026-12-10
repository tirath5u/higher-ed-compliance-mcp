// FSA Partner Connect (fsapartners.ed.gov). FSA publishes no search API, so discovery uses
// its public sitemap (listed in robots.txt): every Knowledge Center page with its URL date and
// last-modified time. Retrieval reads the page itself and lists its attachments. The text of
// key PDF volumes (COD Technical Reference, FAFSA Specifications Guide) comes from the PDF index.
import { UpstreamError, type Fetcher } from '../fetch.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit, SourceFamily, SourceType } from '../types.js';
import { htmlBlocks, pickPassages, sha256, termWords, decode } from '../text.js';
import { normalize } from '../../normalize.js';
import * as pdfindex from './pdfindex.js';

const SITE = 'https://fsapartners.ed.gov';
const PUBLISHER = 'U.S. Department of Education, Federal Student Aid (FSA Partner Connect)';
const TTL_MS = 6 * 60 * 60 * 1000;
/** A sitemap read with failed pages is kept only briefly, so the next call tries those pages again. */
const PARTIAL_TTL_MS = 2 * 60 * 1000;
/** Sitemap child pages read at most. The count read and the count listed are both reported. */
export const MAX_SITEMAP_PAGES = 40;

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

export interface SitemapStatus {
  pages_listed: number;
  pages_read: number;
  truncated: boolean;
  /** Sitemap pages that could not be read after retries, as "sitemap page N". */
  failed_pages: string[];
}

let cache: { at: number; entries: FsaEntry[]; checkedAt: string; status: SitemapStatus } | undefined;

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

/** FSA's CDN occasionally answers 404 or 5xx for a sitemap page that is there a moment later. */
async function fetchRetry(fetcher: Fetcher, url: string, accept: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetcher(url, { accept });
    } catch (e) {
      const transient = e instanceof UpstreamError && (e.reason === 'timeout' || e.reason === 'network_error' || (e.reason === 'http_error' && (e.status === 404 || (e.status ?? 0) >= 500)));
      if (!transient || attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

export async function loadIndex(fetcher: Fetcher): Promise<{ entries: FsaEntry[]; checkedAt: string; status: SitemapStatus }> {
  if (cache && Date.now() - cache.at < (cache.status.failed_pages.length ? PARTIAL_TTL_MS : TTL_MS)) return cache;
  const idx = (await fetchRetry(fetcher, `${SITE}/sitemap.xml`, 'application/xml')).body.toString('utf8');
  const listed = [...idx.matchAll(/<loc>(https:\/\/fsapartners\.ed\.gov\/sitemap\.xml\?page=\d+)<\/loc>/g)].map((m) => decode(m[1]!));
  const pages = listed.slice(0, MAX_SITEMAP_PAGES);
  const entries: FsaEntry[] = [];
  const failed: string[] = [];
  let lastError: UpstreamError | undefined;
  // One unreadable page does not discard the pages that were read: it is reported instead.
  for (const p of pages) {
    try {
      entries.push(...parseSitemap((await fetchRetry(fetcher, p, 'application/xml')).body.toString('utf8')));
    } catch (e) {
      if (!(e instanceof UpstreamError)) throw e;
      lastError = e;
      failed.push(`fsapartners.ed.gov sitemap page ${new URL(p).searchParams.get('page') ?? '?'}`);
    }
  }
  if (pages.length && failed.length === pages.length) throw lastError!;
  cache = { at: Date.now(), entries, checkedAt: new Date().toISOString(), status: { pages_listed: listed.length, pages_read: pages.length - failed.length, truncated: listed.length > pages.length, failed_pages: failed } };
  return cache;
}

const titleFromPath = (p: string) => p.split('/').pop()!.replace(/-/g, ' ');
/** The date a page last changed, as far as the sitemap says: its last-modified date, else its URL date. */
const changedOn = (e: FsaEntry) => [e.lastmod, e.date].filter(Boolean).sort().pop() ?? '';

export function rank(entries: FsaEntry[], family: SourceFamily, f: SearchFilters): FsaEntry[] {
  const words = termWords(f.terms);
  return entries
    .filter((e) => e.family === family)
    .filter((e) => !f.award_year || e.award_year === f.award_year)
    .filter((e) => !f.date_from || changedOn(e) >= f.date_from)
    .filter((e) => !f.date_to || changedOn(e) <= f.date_to)
    .map((e) => ({ e, s: words.filter((w) => e.words.has(w)).length }))
    .filter((x) => !words.length || x.s >= Math.max(1, Math.ceil(words.length / 2)))
    .sort((a, b) => b.s - a.s || changedOn(b.e).localeCompare(changedOn(a.e)))
    .map((x) => x.e);
}

/** A sitemap hit. The URL date is the date in the page address (usually the first posting);
 *  the publication date is only reported once the page itself is retrieved. */
export function toHit(e: FsaEntry): SearchHit {
  return {
    source: e.family,
    ref: e.path,
    title: titleFromPath(e.path),
    publisher: PUBLISHER,
    official_url: `${SITE}/${e.path}`,
    source_type: FSA_FAMILIES[e.family]!.type,
    url_date: e.date,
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

export interface FsaSearch {
  hits: SearchHit[];
  other_award_year_results: SearchHit[];
  notes: string[];
  failed: string[];
  /** True when the live sitemap could not be read at all: any hits come only from the bundled PDF index. */
  live_unavailable?: boolean;
}

export async function search(family: SourceFamily, f: SearchFilters, fetcher: Fetcher): Promise<FsaSearch> {
  const ay = impliedAwardYear(f);
  const terms = f.terms.map((t) => t.replace(/(?:^|\s)20\d{2}-(?:\d{2}|20\d{2})(?=\s|$)/g, ' ').trim()).filter(Boolean);
  const notes: string[] = [];
  const failed: string[] = [];
  // Indexed PDF volumes first: they carry page-level text, not just a posting.
  const indexed = f.date_from || f.date_to ? [] : pdfindex.search(family, f, ay, terms);
  let pages: SearchHit[] = [];
  let other: SearchHit[] = [];
  try {
    const { entries, status } = await loadIndex(fetcher);
    if (status.truncated) notes.push(`The FSA sitemap lists ${status.pages_listed} pages; only the first ${MAX_SITEMAP_PAGES} were requested, so some postings may be missing.`);
    if (status.failed_pages.length) {
      failed.push(...status.failed_pages);
      notes.push(`${status.failed_pages.length} FSA sitemap page(s) could not be read; postings listed there are missing from these results.`);
    }
    pages = rank(entries, family, { ...f, terms, award_year: ay }).map(toHit);
    if (ay && !pages.length && !indexed.length) {
      other = rank(entries, family, { ...f, terms, award_year: undefined }).slice(0, f.limit).map(toHit);
      if (other.length) notes.push(`Nothing matched for award year ${ay}. other_award_year_results lists postings from other award years; do not apply them to ${ay}.`);
    }
  } catch (e) {
    if (!(e instanceof UpstreamError)) throw e;
    if (!indexed.length) throw e;
    failed.push('fsapartners.ed.gov sitemap');
    notes.push('The live FSA sitemap could not be read. The results are only from the PDF index bundled with this server; current postings were not checked.');
    return { hits: indexed.slice(0, f.limit), other_award_year_results: [], notes, failed, live_unavailable: true };
  }
  return { hits: [...indexed, ...pages].slice(0, f.limit), other_award_year_results: other, notes, failed };
}

/** The "Posted Date" a Knowledge Center page shows, as YYYY-MM-DD. */
export function postedDate(html: string): string | undefined {
  const m = html.match(/Posted Date<\/div>\s*<div[^>]*>\s*([A-Z][a-z]+ \d{1,2}, \d{4})/);
  if (!m) return undefined;
  const d = new Date(`${m[1]} 00:00:00 UTC`);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

export async function get(family: SourceFamily, ref: string, o: GetOptions, fetcher: Fetcher): Promise<RetrievedDoc> {
  if (pdfindex.INDEX_REF.test(ref)) {
    const d = pdfindex.get(family, ref, o);
    if (!d) throw new RefError();
    return d;
  }
  const { entries, status } = await loadIndex(fetcher);
  const e = entries.find((x) => x.path === ref && x.family === family);
  // With sitemap pages unread, a missing ref may sit on one of them: that is an outage, not "not found".
  if (!e && status.failed_pages.length) throw new UpstreamError('http_error', 'fsapartners.ed.gov');
  if (!e) throw new RefError();
  const doc = await fetcher(`${SITE}/${e.path}`, { accept: 'text/html', sameDocument: true });
  const html = doc.body.toString('utf8');
  const title = normalize(decode(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]?.replace(/<[^>]+>/g, '') ?? titleFromPath(e.path)));
  const blocks = htmlBlocks(html, /<main[\s\S]*?<\/main>/i);
  const passages = pickPassages(blocks, o.terms, o.max_passages, (b, i) => `${b.heading ? `${b.heading}, ` : ''}paragraph ${i + 1}`);
  const attachments = [...html.matchAll(/<a[^>]+href="((?:https:\/\/fsapartners\.ed\.gov)?\/sites\/default\/files\/[^"]+\.(pdf|xlsx|xls|docx|doc|zip|xsd|txt|csv))"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => {
    const url = m[1]!.startsWith('http') ? m[1]! : `${SITE}${m[1]}`;
    const indexRef = pdfindex.refForUrl(url);
    return { title: normalize(decode(m[3]!.replace(/<[^>]+>/g, ''))) || m[1]!.split('/').pop()!, official_url: url, format: m[2]!.toLowerCase(), passages_available: Boolean(indexRef), ...(indexRef ? { index_ref: indexRef } : {}) };
  });
  const seen = new Set<string>();
  const uniq = attachments.filter((a) => (seen.has(a.official_url) ? false : (seen.add(a.official_url), true)));
  const notes: string[] = [];
  if (uniq.some((a) => a.index_ref)) notes.push('Attachments with an index_ref have indexed page text: retrieve them with get_public_source using that ref.');
  if (uniq.some((a) => a.format === 'pdf' && !a.index_ref)) notes.push('Other attached PDFs are listed but not read. Open the official link for their contents.');
  const posted = postedDate(html);
  return {
    source: family,
    ref: e.path,
    title,
    publisher: PUBLISHER,
    official_url: `${SITE}/${e.path}`,
    source_type: FSA_FAMILIES[family]!.type,
    publication_date: posted,
    url_date: e.date,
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

/** A ref that is not a page of this source. The message never repeats the ref. */
export class RefError extends Error {
  constructor() {
    super('ref is not a document in this source. Use a ref returned by search_public_sources.');
    this.name = 'RefError';
  }
}

export const __resetCache = () => {
  cache = undefined;
};
