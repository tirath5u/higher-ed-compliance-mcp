// Federal Register (federalregister.gov API, no key). Separates proposed rules, final rules
// and notices, links a rule to its rulemaking siblings by RIN, and names the CFR parts it
// amends so the codified text can be retrieved from eCFR.
import { UpstreamError, type Fetcher } from '../fetch.js';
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
  // A hit's ref must be a well-formed document number; its link must point at that same document.
  return (j.results ?? []).filter((r) => typeof r.document_number === 'string' && CITATION_PATTERNS.fr_doc.test(r.document_number)).map(toHit);
}

function toHit(r: any): SearchHit {
  return {
    source: 'federal_register',
    ref: r.document_number,
    title: r.title,
    publisher: PUBLISHER,
    official_url: officialUrl(r.document_number, r.html_url),
    source_type: frType(r.type),
    publication_date: r.publication_date ?? undefined,
    effective_date: r.effective_on ?? undefined,
    citation: r.citation ?? undefined,
    revision: r.action ?? undefined,
    snippet: r.abstract ? normalize(r.abstract).slice(0, 400) : undefined,
    evidence_status: 'search_hit',
  };
}

export interface FrBlock extends Block {
  page?: number;
  /** Regulatory text: the amendments after "List of Subjects", which change the CFR. */
  amendatory?: boolean;
  /** The CFR section an amendatory block changes, from the instruction or section heading. */
  cfr_section?: string;
  table?: boolean;
}

/** A chunk laid out in columns (runs of spaces inside lines) is a table, not prose or a heading. */
const isTable = (chunk: string) => chunk.split('\n').filter((l) => /\S {3,}\S/.test(l)).length >= 1;

/** Splits GPO full text into paragraphs, tracking the printed FR page and the nearest heading.
 *  Table fragments are never used as headings. Blocks after "List of Subjects" are marked
 *  amendatory, with the CFR section the current amendment instruction changes. */
export function frBlocks(raw: string): FrBlock[] {
  const text = decode(raw.replace(/<[^>]+>/g, ''));
  const out: FrBlock[] = [];
  let page: number | undefined;
  let heading = '';
  let amendatory = false;
  let section: string | undefined;
  const chunks = text.split(/\n\s*\n/);
  chunks.forEach((chunk, ci) => {
    const pm = [...chunk.matchAll(/\[\[Page (\d+)\]\]/g)];
    const body = normalize(chunk.replace(/\[\[Page \d+\]\]/g, ' ').replace(/^\s*0\s*$/gm, ' '));
    const table = isTable(chunk);
    // A short title-case line right before or after a table is a column or caption fragment.
    const nearTable = (ci > 0 && isTable(chunks[ci - 1]!)) || (ci + 1 < chunks.length && isTable(chunks[ci + 1]!));
    if (body && amendatory) {
      const ins = body.match(/^\d+\.\s+(?:Amend|Revise|Add|Remove|Redesignate)?\s*(?:by revising\s+)?(?:Section|Sec\.)\s+(\d+\.\d+)/);
      if (ins) section = ins[1];
    }
    if (body) {
      if (/^List of Subjects in \d+ CFR/.test(body)) {
        amendatory = true;
        heading = body.slice(0, 160);
      } else if (amendatory && /^PART \d+/.test(body) && body.length < 200) {
        heading = body.slice(0, 160);
        section = undefined;
      } else if (/^Sec\. \d+\.\d+/.test(body) && body.length < 200) {
        heading = body.slice(0, 160);
        if (amendatory) section = body.match(/^Sec\. (\d+\.\d+)/)![1];
      } else if (!table && ((/^[IVX]+\. [A-Z]/.test(body) && body.length < 160) || (!nearTable && /^[A-Z][A-Za-z ,'-]{3,120}$/.test(body) && body.length < 120 && !/\.$/.test(body)))) {
        heading = body.slice(0, 160);
      } else if (body.length > 40) {
        out.push({ heading, text: body, page, amendatory: amendatory || undefined, cfr_section: amendatory ? section : undefined, table: table || undefined });
      }
    }
    if (pm.length) page = Number(pm[pm.length - 1]![1]);
  });
  return out;
}

/** CFR title of a section, from the parts this document references (Education rules are Title 34). */
function titleOf(section: string, r: any): string {
  const part = section.split('.')[0];
  const ref = (r.cfr_references ?? []).find((c: any) => String(c.part) === part);
  return String(ref?.title ?? (Number(part) >= 600 && Number(part) <= 699 ? 34 : 26));
}

/** The official full-text URL shape for one document number. */
const rawTextUrlFor = (ref: string) => new RegExp(`^https://www\\.federalregister\\.gov/documents/full_text/text/\\d{4}/\\d{2}/\\d{2}/${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.txt$`);
const htmlUrlFor = (ref: string) => new RegExp(`^https://www\\.federalregister\\.gov/documents/\\d{4}/\\d{2}/\\d{2}/${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[a-z0-9-]{1,200}$`);

/** The document's own federalregister.gov page if the metadata link names it, else the official short link. */
const officialUrl = (ref: string, html: unknown) => (typeof html === 'string' && htmlUrlFor(ref).test(html) ? html : `https://www.federalregister.gov/d/${ref}`);

export async function get(ref: string, o: GetOptions, fetcher: Fetcher): Promise<RetrievedDoc> {
  const meta = await fetcher(`${API}/documents/${encodeURIComponent(ref)}.json?${q(FIELDS.map((f) => ['fields[]', f]))}`, { accept: 'application/json', sameDocument: true });
  const r = JSON.parse(meta.body.toString('utf8'));
  // Everything returned is bound to the requested document number: the metadata must name it,
  // the text URL must be the official full-text path for it, and the text's own FR Doc line
  // must match. Any mismatch withholds the document rather than citing one under another's ref.
  if (r.document_number !== ref) throw new UpstreamError('source_mismatch', 'www.federalregister.gov');
  const notes: string[] = [];
  let blocks: FrBlock[] = [];
  let hash = sha256(meta.body);
  if (r.raw_text_url) {
    if (!rawTextUrlFor(ref).test(r.raw_text_url)) throw new UpstreamError('source_mismatch', 'www.federalregister.gov');
    const raw = await fetcher(r.raw_text_url, { accept: 'text/plain', sameDocument: true });
    const text = raw.body.toString('utf8');
    const docLines = [...text.matchAll(/\[FR Doc\.\s+([0-9A-Za-z-]+)\s/g)].map((m) => m[1]);
    // The text must carry its own FR Doc marker for this document: a missing marker is not proof.
    if (!docLines.length || docLines.some((d) => d !== ref)) throw new UpstreamError('source_mismatch', 'www.federalregister.gov');
    hash = sha256(raw.body);
    blocks = frBlocks(text);
  } else notes.push('No full text published by the Federal Register API for this document; only metadata was retrieved.');
  // In a rule, the amendatory text is what changes the law: it outranks preamble discussion
  // and impact-analysis tables that use the same words.
  const rule = ['final_rule', 'proposed_rule'].includes(frType(r.type));
  const bonus = (b: Block) => ((b as FrBlock).amendatory && rule ? 3 : 0) - ((b as FrBlock).table ? 2 : 0);
  const pin = (b: Block) => {
    const f = b as FrBlock;
    const where = f.amendatory ? `regulatory text${f.cfr_section ? `, amending ${titleOf(f.cfr_section, r)} CFR ${f.cfr_section}` : ''}` : f.table ? 'table' : '';
    return `${r.volume} FR ${f.page ?? r.start_page}${f.heading ? `, ${f.heading}` : ''}${where ? ` (${where})` : ''}`;
  };
  const passages = pickPassages(blocks, o.terms, o.max_passages, pin, bonus);
  const related: RetrievedDoc['related'] = [];
  // Exact sections come from the rule's own amendatory instructions; parts come from FR metadata.
  const sections = [...new Set(blocks.filter((b) => b.amendatory && b.cfr_section).map((b) => b.cfr_section!))];
  for (const s of sections.slice(0, 40)) related.push({ relation: 'amends_cfr_section', source: 'ecfr', ref: `${titleOf(s, r)} CFR ${s}` });
  for (const c of r.cfr_references ?? []) related.push({ relation: 'cfr_part_referenced', source: 'ecfr', ref: `${c.title} CFR ${c.part}` });
  if (sections.length) notes.push('amends_cfr_section entries are read from the amendatory instructions in this document. cfr_part_referenced entries are part-level references from Federal Register metadata.');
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
    official_url: officialUrl(ref, r.html_url),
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
