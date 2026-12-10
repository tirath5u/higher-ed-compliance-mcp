// IRS (irs.gov). No search API, so a registry of the official 1098-T pages is read live and
// searched by section. 1098-T box guidance (Form instructions) is kept separate from IRIS
// transmission procedure (Pub 5718, in the bundled snapshot index).
import type { Fetcher } from '../fetch.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit, SourceType } from '../types.js';
import { decode, htmlBlocks, pickPassages, score, sha256, type Block } from '../text.js';
import { normalize } from '../../normalize.js';

const PUBLISHER = 'Internal Revenue Service';
const TTL_MS = 6 * 60 * 60 * 1000;

export const IRS_DOCS: Record<string, { url: string; title: string; type: SourceType; covers: string }> = {
  i1098et: { url: 'https://www.irs.gov/instructions/i1098et', title: 'Instructions for Forms 1098-E and 1098-T', type: 'irs_instructions', covers: '1098-T box-by-box filing and furnishing rules' },
  'about-form-1098-t': { url: 'https://www.irs.gov/forms-pubs/about-form-1098-t', title: 'About Form 1098-T, Tuition Statement', type: 'irs_web_page', covers: 'current form, instructions and recent developments' },
  i1099gi: { url: 'https://www.irs.gov/instructions/i1099gi', title: 'General Instructions for Certain Information Returns', type: 'irs_instructions', covers: 'corrections, TIN rules, due dates and penalties for information returns' },
  p970: { url: 'https://www.irs.gov/publications/p970', title: 'Publication 970, Tax Benefits for Education', type: 'irs_publication', covers: 'education credits and how students use Form 1098-T' },
  iris: { url: 'https://www.irs.gov/filing/e-file-information-returns-with-iris', title: 'E-file information returns with IRIS', type: 'irs_web_page', covers: 'IRIS overview; transmission rules are in Pub 5718 (bundled snapshot)' },
};

const cache = new Map<string, { at: number; html: string; body: Buffer; retrievedAt: string }>();
async function load(key: string, fetcher: Fetcher) {
  const c = cache.get(key);
  if (c && Date.now() - c.at < TTL_MS) return c;
  const d = await fetcher(IRS_DOCS[key]!.url, { accept: 'text/html', sameDocument: true });
  const v = { at: Date.now(), html: d.body.toString('utf8'), body: d.body, retrievedAt: d.retrievedAt };
  cache.set(key, v);
  return v;
}

function meta(html: string) {
  const taxYear = html.match(/<h1[^>]*>[\s\S]{0,400}?\((20\d{2})\)/)?.[1] ?? html.match(/\((20\d{2})\)/)?.[1];
  const reviewed = normalize(decode(html.match(/Page Last Reviewed or Updated:([\s\S]{0,80}?)</)?.[1] ?? ''));
  return { taxYear, reviewed };
}

/** Blocks with the form each belongs to. The 1098-E and 1098-T instructions share one page, so a
 *  block is tagged with the last form named in a heading before it. 1098-E sections are left out
 *  unless a term asks for 1098-E. */
function blocksOf(html: string, terms: string[] = []): (Block & { form?: string })[] {
  let form: string | undefined;
  const out = htmlBlocks(html, /<main[\s\S]*?<\/main>/i)
    // Drop the page's own navigation and the box-list table of contents under the title.
    .filter((b) => b.heading && !/^Access your tax information/.test(b.heading) && !/\(20\d{2}\) > [^>]*$/.test(b.heading))
    .map((b) => {
      const all = [...b.heading.matchAll(/Form (1098-[ET])\b/g)];
      if (all.length) form = all[all.length - 1]![1];
      return { ...b, form };
    });
  return terms.some((t) => t.includes('1098-e')) ? out : out.filter((b) => b.form !== '1098-E');
}

/** "1098-T Box 1" means box 1 of Form 1098-T: the form name selects the form's sections (see
 *  blocksOf) and is dropped from the phrase, so the box heading itself ranks first. */
export function boxTerms(terms: string[]): string[] {
  return terms.map((t) => t.replace(/(^|\s)(form )?1098-t(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim() || t);
}

export async function search(f: SearchFilters, fetcher: Fetcher): Promise<{ hits: SearchHit[]; failed: string[] }> {
  const hits: (SearchHit & { s: number })[] = [];
  const failed: string[] = [];
  for (const [key, d] of Object.entries(IRS_DOCS)) {
    try {
      const { html } = await load(key, fetcher);
      const { taxYear, reviewed } = meta(html);
      if (f.tax_year && taxYear && taxYear !== f.tax_year) continue;
      const blocks = blocksOf(html, f.terms);
      const terms = boxTerms(f.terms);
      const own = (b: Block) => b.heading.split(' > ').slice(-1)[0] ?? '';
      const best = blocks.map((b) => ({ b, s: score(`${b.heading} ${b.text}`, terms) + score(own(b), terms) })).sort((a, b) => b.s - a.s)[0];
      const s = f.terms.length ? (best?.s ?? 0) + score(d.title, f.terms) : 1;
      if (f.terms.length && s < 1) continue;
      hits.push({ s, source: 'irs_1098t', ref: key, title: d.title, publisher: PUBLISHER, official_url: d.url, source_type: d.type, tax_year: taxYear, revision: reviewed ? `page last reviewed or updated ${reviewed}` : undefined, snippet: best?.b ? `${best.b.heading}: ${best.b.text.slice(0, 300)}` : d.covers, evidence_status: 'search_hit' });
    } catch {
      failed.push(key);
    }
  }
  return { hits: hits.sort((a, b) => b.s - a.s).slice(0, f.limit).map(({ s: _s, ...h }) => h), failed };
}

export async function get(ref: string, o: GetOptions, fetcher: Fetcher): Promise<RetrievedDoc> {
  const d = IRS_DOCS[ref];
  if (!d) throw new Error(`ref must be one of: ${Object.keys(IRS_DOCS).join(', ')}`);
  const page = await load(ref, fetcher);
  const { taxYear, reviewed } = meta(page.html);
  const blocks = blocksOf(page.html, o.terms);
  const passages = pickPassages(blocks, boxTerms(o.terms), o.max_passages, (b: Block & { form?: string }) => `${d.title}${taxYear ? ` (${taxYear})` : ''}${b.form ? `, Form ${b.form}` : ''}, ${(b.heading || 'introduction').split(' > ').slice(-1)[0]}${b.anchor ? ` [#${b.anchor}]` : ''}`);
  const notes: string[] = [];
  if (ref === 'iris' || o.terms.some((t) => /iris|transmission|a2a|replacement/.test(t))) notes.push('IRIS transmission procedure (corrections versus replacements, receipt IDs) is in IRS Pub 5718. Retrieve it from bundled_snapshots (ref irs.p5718); it is a different source from the 1098-T box instructions.');
  return {
    source: 'irs_1098t',
    ref,
    title: d.title,
    publisher: PUBLISHER,
    official_url: d.url,
    source_type: d.type,
    tax_year: taxYear,
    revision: reviewed ? `page last reviewed or updated ${reviewed}` : undefined,
    retrieved_at: page.retrievedAt,
    content_sha256: sha256(page.body),
    evidence_status: passages.length ? 'retrieved' : 'retrieved_no_matching_passage',
    passages,
    related: [],
    attachments: [],
    notes,
  };
}

export const __resetCache = () => cache.clear();
