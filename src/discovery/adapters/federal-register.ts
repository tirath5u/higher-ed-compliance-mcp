// Federal Register (federalregister.gov API, no key). Separates proposed rules, final rules
// and notices, links a rule to its rulemaking siblings by RIN, and names the CFR parts it
// amends so the codified text can be retrieved from eCFR.
import type { Fetcher } from '../fetch.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit, SourceType } from '../types.js';
import type { Block } from '../text.js';
import { decode, pickPassages, sha256 } from '../text.js';
import { normalize } from '../../normalize.js';
import { CITATION_PATTERNS } from '../vocab.js';

const API = 'https://www.federalregister.gov/api/v1';
const PUBLISHER = 'Office of the Federal Register (National Archives) and Government Publishing Office';
const FIELDS = ['document_number', 'title', 'type', 'action', 'publication_date', 'effective_on', 'comments_close_on', 'cfr_references', 'html_url', 'raw_text_url', 'regulation_id_numbers', 'citation', 'abstract', 'dates', 'volume', 'start_page', 'end_page', 'docket_ids', 'agencies'];

const TYPE_TO_FR: Partial<Record<SourceType, string>> = { proposed_rule: 'PRORULE', final_rule: 'RULE', notice: 'NOTICE' };
export function frType(t: string | undefined): SourceType {
  if (t === 'Proposed Rule') return 'proposed_rule';
  if (t === 'Rule') return 'final_rule';
  if (t === 'Notice') return 'notice';
  return 'other_official';
}

const q = (params: [string, string][]) => params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

export async function search(f: SearchFilters, fetcher: Fetcher): Promise<SearchHit[]> {
  const p: [string, string][] = [['per_page', String(f.limit)], ['order', f.terms.length ? 'relevance' : 'newest']];
  for (const k of FIELDS) p.push(['fields[]', k]);
  if (f.terms.length) p.push(['conditions[term]', f.terms.map((t) => (t.includes(' ') ? `"${t}"` : t)).join(' ')]);
  const tax = f.tax_year || f.terms.some((t) => /1098|irs|tax|iris|tin/.test(t));
  p.push(['conditions[agencies][]', 'education-department']);
  if (tax) p.push(['conditions[agencies][]', 'internal-revenue-service']);
  const frT = f.document_type ? TYPE_TO_FR[f.document_type] : undefined;
  if (frT) p.push(['conditions[type][]', frT]);
  if (f.date_from) p.push(['conditions[publication_date][gte]', f.date_from]);
  if (f.date_to) p.push(['conditions[publication_date][lte]', f.date_to]);
  const cfr = f.citation?.match(CITATION_PATTERNS.cfr);
  if (cfr) {
    p.push(['conditions[cfr][title]', cfr[1]!]);
    p.push(['conditions[cfr][part]', cfr[2]!]);
  }
  const doc = await fetcher(`${API}/documents.json?${q(p)}`, { accept: 'application/json' });
  const j = JSON.parse(doc.body.toString('utf8')) as { results?: any[] };
  return (j.results ?? []).map(toHit);
}

function toHit(r: any): SearchHit {
  return {
    source: 'federal_register',
    ref: r.document_number,
    title: r.title,
    publisher: PUBLISHER,
    official_url: r.html_url,
    source_type: frType(r.type),
    publication_date: r.publication_date ?? undefined,
    effective_date: r.effective_on ?? undefined,
    citation: r.citation ?? undefined,
    revision: r.action ?? undefined,
    snippet: r.abstract ? normalize(r.abstract).slice(0, 400) : undefined,
    evidence_status: 'search_hit',
  };
}

/** Splits GPO full text into paragraphs, tracking the printed FR page and the nearest heading. */
export function frBlocks(raw: string): (Block & { page?: number })[] {
  const text = decode(raw.replace(/<[^>]+>/g, ''));
  const out: (Block & { page?: number })[] = [];
  let page: number | undefined;
  let heading = '';
  for (const chunk of text.split(/\n\s*\n/)) {
    const pm = [...chunk.matchAll(/\[\[Page (\d+)\]\]/g)];
    const body = normalize(chunk.replace(/\[\[Page \d+\]\]/g, ' '));
    if (body) {
      if (/^Sec\. \d+\.\d+/.test(body) || (/^[IVX]+\. [A-Z]/.test(body) && body.length < 160) || (/^[A-Z][A-Za-z ,'-]{3,120}$/.test(body) && body.length < 120 && !/\.$/.test(body))) heading = body.slice(0, 160);
      else if (body.length > 40) out.push({ heading, text: body, page });
    }
    if (pm.length) page = Number(pm[pm.length - 1]![1]);
  }
  return out;
}

export async function get(ref: string, o: GetOptions, fetcher: Fetcher): Promise<RetrievedDoc> {
  const meta = await fetcher(`${API}/documents/${encodeURIComponent(ref)}.json?${q(FIELDS.map((f) => ['fields[]', f]))}`, { accept: 'application/json' });
  const r = JSON.parse(meta.body.toString('utf8'));
  const notes: string[] = [];
  let blocks: (Block & { page?: number })[] = [];
  let hash = sha256(meta.body);
  if (r.raw_text_url) {
    const raw = await fetcher(r.raw_text_url, { accept: 'text/plain' });
    hash = sha256(raw.body);
    blocks = frBlocks(raw.body.toString('utf8'));
  } else notes.push('No full text published by the Federal Register API for this document; only metadata was retrieved.');
  const passages = pickPassages(blocks, o.terms, o.max_passages, (b: any) => `${r.volume} FR ${b.page ?? r.start_page}${b.heading ? `, ${b.heading}` : ''}`);
  const related: RetrievedDoc['related'] = [];
  for (const c of r.cfr_references ?? []) related.push({ relation: 'amends_or_cites_cfr', source: 'ecfr', ref: `${c.title} CFR ${c.part}` });
  for (const rin of (r.regulation_id_numbers ?? []).slice(0, 2)) {
    try {
      const p: [string, string][] = [['per_page', '20'], ['order', 'oldest'], ['conditions[regulation_id_number]', rin], ['fields[]', 'document_number'], ['fields[]', 'title'], ['fields[]', 'type'], ['fields[]', 'publication_date']];
      const sib = JSON.parse((await fetcher(`${API}/documents.json?${q(p)}`, { accept: 'application/json' })).body.toString('utf8'));
      for (const s of sib.results ?? []) if (s.document_number !== ref) related.push({ relation: `same_rulemaking_rin_${rin}`, source: 'federal_register', ref: s.document_number, title: s.title, source_type: frType(s.type), publication_date: s.publication_date });
    } catch {
      notes.push(`Could not check other documents in rulemaking ${rin}.`);
    }
  }
  if (frType(r.type) === 'proposed_rule') notes.push('This is a proposed rule. It is not binding. Check the related documents for a final rule in the same rulemaking.');
  if (r.comments_close_on) notes.push(`Comments closed or close on ${r.comments_close_on}.`);
  if (r.dates) notes.push(`DATES (from the document): ${normalize(r.dates).slice(0, 300)}`);
  return {
    source: 'federal_register',
    ref,
    title: r.title,
    publisher: PUBLISHER,
    official_url: r.html_url,
    source_type: frType(r.type),
    publication_date: r.publication_date ?? undefined,
    effective_date: r.effective_on ?? undefined,
    revision: r.action ?? undefined,
    citation: r.citation ?? undefined,
    retrieved_at: meta.retrievedAt,
    content_sha256: hash,
    evidence_status: passages.length ? 'retrieved' : 'retrieved_no_matching_passage',
    passages,
    related,
    attachments: [],
    notes,
  };
}
