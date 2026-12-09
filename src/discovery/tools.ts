// The live discovery tools. Off unless HECM_DISCOVERY=on, so the default local install stays
// offline and the two existing traces are unchanged. Inputs are enums, dates, validated
// public research terms and per-source reference shapes: never free text, URLs or identifiers.
import { z } from 'zod';
import { officialFetch, UpstreamError, OFFICIAL_HOSTS, type Fetcher } from './fetch.js';
import { BoundaryError, checkTerms, CITATION_PATTERNS } from './vocab.js';
import { SOURCE_FAMILIES, SOURCE_TYPES, type SearchHit, type SourceFamily, type SearchFilters } from './types.js';
import * as fr from './adapters/federal-register.js';
import * as ecfr from './adapters/ecfr.js';
import * as govinfo from './adapters/govinfo.js';
import * as fsa from './adapters/fsa.js';
import * as irs from './adapters/irs.js';
import * as bundled from './adapters/bundled.js';
import * as pdfindex from './adapters/pdfindex.js';

export const discoveryEnabled = () => process.env.HECM_DISCOVERY === 'on';
export { OFFICIAL_HOSTS };

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const AY = z.string().regex(/^20\d{2}-\d{2}$/);
const TY = z.string().regex(/^20\d{2}$/);
const TERMS = z.array(z.string().max(60)).max(6);
const CITATION = z.string().max(40).refine((c) => Object.values(CITATION_PATTERNS).some((r) => r.test(c)), 'citation');

export const SearchInput = z
  .object({
    source: z.enum(SOURCE_FAMILIES),
    terms: TERMS.optional(),
    award_year: AY.optional(),
    tax_year: TY.optional(),
    date_from: DATE.optional(),
    date_to: DATE.optional(),
    document_type: z.enum(SOURCE_TYPES).optional(),
    citation: CITATION.optional(),
    as_of: DATE.optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const REF_SHAPES: Record<SourceFamily, RegExp> = {
  federal_register: CITATION_PATTERNS.fr_doc,
  ecfr: CITATION_PATTERNS.cfr,
  govinfo: govinfo.GOVINFO_REF,
  fsa_announcements: /^knowledge-center\/[a-z0-9\-/]{5,240}$/,
  fsa_dear_colleague_letters: /^knowledge-center\/[a-z0-9\-/]{5,240}$/,
  fsa_handbook: /^knowledge-center\/[a-z0-9\-/]{5,240}$/,
  fsa_technical_references: /^(knowledge-center\/[a-z0-9\-/]{5,240}|index\/[a-z0-9-]{3,40})$/,
  fsa_application_processing: /^(knowledge-center\/[a-z0-9\-/]{5,240}|index\/[a-z0-9-]{3,40})$/,
  irs_1098t: /^[a-z0-9-]{2,30}$/,
  bundled_snapshots: /^[a-z]+\.[a-z0-9.\-]{2,40}$/,
};

export const GetInput = z
  .object({
    source: z.enum(SOURCE_FAMILIES),
    ref: z.string().max(260),
    terms: TERMS.optional(),
    as_of: DATE.optional(),
    max_passages: z.number().int().min(1).max(12).optional(),
  })
  .strict();

export const WhatsNewInput = z
  .object({
    sources: z.array(z.enum(SOURCE_FAMILIES)).min(1).max(SOURCE_FAMILIES.length).optional(),
    since: DATE,
    until: DATE.optional(),
    terms: TERMS.optional(),
    award_year: AY.optional(),
    limit_per_source: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export const DescribeInput = z.object({}).strict();

const isFsa = (s: SourceFamily) => s in fsa.FSA_FAMILIES;

export const COVERAGE: Record<SourceFamily, { status: 'live' | 'indexed' | 'live_partial'; publisher: string; search: string; passages: string; missing?: string }> = {
  federal_register: { status: 'live', publisher: 'federalregister.gov API', search: 'full-text, agency (Education, IRS), type, dates, CFR part', passages: 'full text with printed FR page pinpoints; rulemaking siblings by RIN' },
  ecfr: { status: 'live', publisher: 'ecfr.gov API', search: 'full-text in Titles 26 and 34, point in time', passages: 'section text with paragraph pinpoints, any date since 2017; amendment history' },
  govinfo: { status: 'live', publisher: 'api.govinfo.gov (needs GOVINFO_API_KEY on the server)', search: 'FR, CFR, public laws, U.S. Code, Statutes at Large', passages: 'text renditions with page or paragraph pinpoints' },
  fsa_announcements: { status: 'live', publisher: 'fsapartners.ed.gov sitemap and pages', search: 'title words, URL date, award year', passages: 'page text with heading pinpoints; attachments listed' },
  fsa_dear_colleague_letters: { status: 'live', publisher: 'fsapartners.ed.gov sitemap and pages', search: 'title words, URL date', passages: 'page text with heading pinpoints; attachments listed' },
  fsa_handbook: { status: 'live', publisher: 'fsapartners.ed.gov sitemap and pages', search: 'chapter titles by award year (2020-21 onward)', passages: 'chapter text with heading pinpoints' },
  fsa_technical_references: { status: 'live_partial', publisher: 'fsapartners.ed.gov sitemap and pages, plus the PDF index', search: 'COD Technical Reference and schema postings by award year; indexed page text of 2026-27 COD Tech Ref Volumes 2 and 6', passages: 'posting pages with heading pinpoints; indexed volumes with PDF page and table entry pinpoints (for example the COD Edits table row for an edit number)', missing: 'Only the volumes listed in pdf_index have page text. Other COD Technical Reference volumes and other award years are postings only. The 5.0e and 5.0d XSDs are in bundled_snapshots.' },
  fsa_application_processing: { status: 'live_partial', publisher: 'fsapartners.ed.gov sitemap and pages, plus the PDF index', search: 'FAFSA Specifications Guide and ISIR postings by award year; indexed page text of 2026-27 FAFSA Specifications Guide Volumes 5 (edits and rejects) and 7 (comment codes)', passages: 'posting pages with heading pinpoints; indexed volumes with PDF page and table entry pinpoints (reject codes, comment codes)', missing: 'Only the volumes listed in pdf_index have page text. ISIR record layouts (Volume 4A), other volumes and other award years are postings only.' },
  irs_1098t: { status: 'live', publisher: 'irs.gov pages: ' + Object.keys(irs.IRS_DOCS).join(', '), search: 'section text of the registered 1098-T pages', passages: 'section pinpoints with tax year and last-reviewed date' },
  bundled_snapshots: { status: 'indexed', publisher: 'hash-verified snapshots in the package', search: 'text of COD 5.0e/5.0d XSDs, COD 5.0e posting, IRS Pub 5718, FIRE transition page, 26 CFR 301.6011-2', passages: 'PDF page, XSD line and element path pinpoints; works offline' },
};

let fetcher: Fetcher = officialFetch;
export const __setFetcher = (f: Fetcher) => {
  fetcher = f;
};

function filtersOf(i: z.infer<typeof SearchInput>): SearchFilters {
  return { terms: checkTerms(i.terms ?? []), award_year: i.award_year, tax_year: i.tax_year, date_from: i.date_from, date_to: i.date_to, document_type: i.document_type, citation: i.citation, as_of: i.as_of, limit: i.limit ?? 8 };
}

interface OneSearch {
  hits: SearchHit[];
  failed?: string[];
  notes?: string[];
  other_award_year_results?: SearchHit[];
  live_unavailable?: boolean;
}

async function searchOne(source: SourceFamily, f: SearchFilters): Promise<OneSearch> {
  if (source === 'federal_register') return { hits: await fr.search(f, fetcher) };
  if (source === 'ecfr') return { hits: await ecfr.search(f, fetcher) };
  if (source === 'govinfo') return { hits: await govinfo.search(f, fetcher) };
  if (source === 'irs_1098t') return irs.search(f, fetcher);
  if (source === 'bundled_snapshots') return { hits: bundled.search(f) };
  return fsa.search(source, f, fetcher);
}

const unavailable = (source: SourceFamily, e: unknown) => ({
  source,
  check_status: 'could_not_check' as const,
  reason: e instanceof UpstreamError ? e.reason + (e.status ? ` ${e.status}` : '') : 'error',
  meaning: 'The source could not be reached or read. This is not evidence that nothing exists.',
});

export async function searchPublicSources(raw: unknown) {
  const i = SearchInput.parse(raw);
  const f = filtersOf(i);
  const checkedAt = new Date().toISOString();
  try {
    const { hits, failed, notes = [], other_award_year_results, live_unavailable } = await searchOne(i.source, f);
    const cov = COVERAGE[i.source];
    if (!hits.length && cov.missing) notes.push(`No results. Known gap for this source: ${cov.missing}`);
    return {
      source: i.source,
      check_status: live_unavailable ? 'could_not_check' : failed?.length ? 'partial' : 'checked',
      ...(live_unavailable ? { results_from: 'bundled_pdf_index_only', meaning: 'The live source could not be reached. Results come only from the PDF index bundled with this server; this is not evidence that nothing newer exists.' } : {}),
      checked_at: checkedAt,
      coverage: cov,
      could_not_check: failed ?? [],
      result_count: hits.length,
      results: hits,
      ...(other_award_year_results?.length ? { other_award_year_results } : {}),
      notes,
      note: 'These are search hits, not evidence. Retrieve a result with get_public_source before relying on it.',
    };
  } catch (e) {
    if (e instanceof BoundaryError) throw e;
    return { ...unavailable(i.source, e), checked_at: checkedAt, coverage: COVERAGE[i.source], results: [] };
  }
}

/** Errors never repeat the ref: a ref is only ever looked up against official listings. */
export async function getPublicSource(raw: unknown) {
  const i = GetInput.parse(raw);
  if (!REF_SHAPES[i.source].test(i.ref)) throw new BoundaryError(`ref does not have the shape of a ${i.source} reference. Use a ref returned by search_public_sources.`);
  const o = { terms: checkTerms(i.terms ?? []), as_of: i.as_of, max_passages: i.max_passages ?? 5 };
  try {
    if (i.source === 'federal_register') return await fr.get(i.ref, o, fetcher);
    if (i.source === 'ecfr') return await ecfr.get(i.ref, o, fetcher);
    if (i.source === 'govinfo') return await govinfo.get(i.ref, o, fetcher);
    if (i.source === 'irs_1098t') return await irs.get(i.ref, o, fetcher);
    if (i.source === 'bundled_snapshots') return bundled.get(i.ref, o);
    if (isFsa(i.source)) return await fsa.get(i.source, i.ref, o, fetcher);
  } catch (e) {
    if (e instanceof BoundaryError) throw e;
    if (e instanceof UpstreamError) return { ...unavailable(i.source, e), evidence_status: 'source_unavailable' };
    return { source: i.source, evidence_status: 'not_found', reason: 'The ref is not a document in this source. Use a ref returned by search_public_sources.' };
  }
  throw new BoundaryError('unknown source');
}

/** eCFR update feed scope: Title 34 Chapter VI (postsecondary education, parts 600-699) and the
 *  Title 26 sections on education credits, Form 1098-T and 1098-E, and information-return filing. */
export function ecfrInScope(title: string, identifier: string): boolean {
  if (title === '34') {
    const part = Number(identifier.split('.')[0]);
    return part >= 600 && part <= 699;
  }
  return /^(1\.25A|1\.221-|1\.6050S|1\.6050E|1\.6109-|301\.6011-2|301\.672[1-4]|301\.6011-|1\.6041-)/.test(identifier);
}
export const ECFR_FEED_SCOPE = 'Title 34 parts 600-699 (postsecondary education) and Title 26 sections on education credits, Forms 1098-T and 1098-E, TINs and information-return filing and penalties.';

export async function whatsNew(raw: unknown) {
  const i = WhatsNewInput.parse(raw);
  const terms = checkTerms(i.terms ?? []);
  const cap = i.limit_per_source ?? 10;
  const sources = i.sources ?? (['federal_register', 'ecfr', 'fsa_announcements', 'fsa_dear_colleague_letters', 'fsa_technical_references', 'fsa_application_processing', 'fsa_handbook', 'irs_1098t'] as SourceFamily[]);
  const out = [];
  for (const source of sources) {
    const checkedAt = new Date().toISOString();
    try {
      let items: SearchHit[] = [];
      let failed: string[] = [];
      let scope: string | undefined;
      if (source === 'ecfr') {
        scope = ECFR_FEED_SCOPE;
        for (const t of ['34', '26']) {
          const v = JSON.parse((await fetcher(`https://www.ecfr.gov/api/versioner/v1/versions/title-${t}.json?issue_date%5Bgte%5D=${i.since}${i.until ? `&issue_date%5Blte%5D=${i.until}` : ''}`, { accept: 'application/json' })).body.toString('utf8'));
          const seen = new Set<string>();
          for (const c of v.content_versions ?? []) {
            if (!c.substantive || c.type !== 'section' || seen.has(c.identifier) || !ecfrInScope(t, String(c.identifier))) continue;
            seen.add(c.identifier);
            items.push({ source: 'ecfr', ref: `${t} CFR ${c.identifier}`, title: `${t} CFR ${String(c.name).replace(/\s+/g, ' ')}`, publisher: 'eCFR', official_url: `https://www.ecfr.gov/current/title-${t}/section-${c.identifier}`, source_type: 'codified_regulation', effective_date: c.date, publication_date: c.issue_date, evidence_status: 'search_hit' });
          }
        }
        if (terms.length) items = items.filter((h) => terms.some((t) => t.split(' ').some((w) => h.title.toLowerCase().includes(w))));
      } else if (source === 'irs_1098t') {
        const r = await irs.search({ terms, limit: 10, date_from: i.since } as SearchFilters, fetcher);
        failed = r.failed;
        items = r.hits.filter((h) => {
          const d = h.revision?.match(/(\d{2})-([A-Za-z]{3})-(\d{4})/);
          if (!d) return true;
          const iso = new Date(`${d[2]} ${d[1]} ${d[3]}`).toISOString().slice(0, 10);
          return iso >= i.since && (!i.until || iso <= i.until);
        });
      } else if (source === 'bundled_snapshots' || source === 'govinfo') {
        items = (await searchOne(source, { terms, date_from: i.since, date_to: i.until, limit: cap })).hits.filter((h) => !h.publication_date || h.publication_date >= i.since);
      } else {
        const r = await searchOne(source, { terms, award_year: i.award_year, date_from: i.since, date_to: i.until, limit: 1000 });
        items = r.hits;
        if (r.live_unavailable) throw new UpstreamError('network_error', 'fsapartners.ed.gov');
        failed = r.failed ?? [];
      }
      out.push({
        source,
        check_status: failed.length ? ('partial' as const) : ('checked' as const),
        checked_at: checkedAt,
        ...(failed.length ? { could_not_check: failed, meaning: 'Some parts of this source could not be read. Updates there may be missing.' } : {}),
        ...(scope ? { scope } : {}),
        total_found: items.length,
        returned: Math.min(items.length, cap),
        items: items.slice(0, cap),
      });
    } catch (e) {
      if (e instanceof BoundaryError) throw e;
      out.push({ ...unavailable(source, e), checked_at: checkedAt, items: [] });
    }
  }
  return { since: i.since, until: i.until ?? null, sources: out, note: 'A source marked could_not_check was not checked, and one marked partial was only partly checked; do not read either as having no updates. total_found counts every match; returned counts the items listed.' };
}

export function describe() {
  return { discovery_enabled: discoveryEnabled(), official_hosts: OFFICIAL_HOSTS, sources: COVERAGE, pdf_index: pdfindex.describeIndex(), govinfo_key_configured: Boolean(process.env[govinfo.GOVINFO_KEY_ENV]) };
}

export { BoundaryError };

/** Hosts the egress guard allows: none unless discovery is on, then the official hosts only. */
export const egressAllowlist = (): readonly string[] => (discoveryEnabled() ? OFFICIAL_HOSTS : []);

/** One-time setup after the bundled sources load. */
export function initDiscovery(): void {
  if (discoveryEnabled()) bundled.registerSchemaNames();
}
