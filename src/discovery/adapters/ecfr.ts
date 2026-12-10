// eCFR (ecfr.gov API, no key): current and point-in-time codified regulations, with the
// amendment history of a section so an as-of answer can say which version it read.
import { UpstreamError, type Fetcher } from '../fetch.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit } from '../types.js';
import { decode, pickPassages, sha256, type Block } from '../text.js';
import { normalize } from '../../normalize.js';
import { CITATION_PATTERNS } from '../vocab.js';

const API = 'https://www.ecfr.gov/api';
const PUBLISHER = 'Office of the Federal Register (National Archives), Electronic Code of Federal Regulations';
const TITLES = ['26', '34'];

const strip = (s: string) => normalize(decode(String(s ?? '').replace(/<[^>]+>/g, '')));

export async function search(f: SearchFilters, fetcher: Fetcher): Promise<SearchHit[]> {
  const cfr = f.citation?.match(CITATION_PATTERNS.cfr);
  const title = cfr?.[1] ?? (f.tax_year || f.terms.some((t) => /1098|irs|tax|tin|iris/.test(t)) ? '26' : '34');
  if (!TITLES.includes(title)) return [];
  const p = new URLSearchParams({ per_page: String(f.limit), order: 'relevance' });
  if (f.terms.length) p.set('query', f.terms.map((t) => (t.includes(' ') ? `"${t}"` : t)).join(' '));
  p.set('hierarchy[title]', title);
  if (cfr?.[2]) p.set('hierarchy[part]', cfr[2]);
  if (cfr?.[3]) p.set('hierarchy[section]', `${cfr[2]}.${cfr[3]}`);
  if (f.as_of) p.set('date', f.as_of);
  if (!f.terms.length && !cfr) return [];
  const j = JSON.parse((await fetcher(`${API}/search/v1/results?${p}`, { accept: 'application/json' })).body.toString('utf8'));
  return (j.results ?? [])
    .filter((r: any) => r.hierarchy?.section)
    .map((r: any): SearchHit => {
      const ref = `${r.hierarchy.title} CFR ${r.hierarchy.section}`;
      return {
        source: 'ecfr',
        ref,
        title: `${ref} ${strip(r.headings?.section)}`,
        publisher: PUBLISHER,
        official_url: `https://www.ecfr.gov/current/title-${r.hierarchy.title}/section-${r.hierarchy.section}`,
        source_type: 'codified_regulation',
        effective_date: r.starts_on ?? undefined,
        revision: r.ends_on ? `version in force ${r.starts_on} to ${r.ends_on}` : `version in force from ${r.starts_on}`,
        citation: ref,
        snippet: strip(r.full_text_excerpt).slice(0, 400),
        evidence_status: 'search_hit',
      };
    });
}

const ROMAN = /^(i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii|xiii|xiv|xv|xvi|xvii|xviii|xix|xx)$/;
/** Builds paragraph designations like (a)(1)(ii) from the leading markers of each paragraph. */
export function ecfrBlocks(xml: string, citation: string): (Block & { para: string })[] {
  const out: (Block & { para: string })[] = [];
  const stack: string[] = [];
  const heading = strip(xml.match(/<HEAD>([\s\S]*?)<\/HEAD>/)?.[1] ?? '');
  for (const m of xml.matchAll(/<P>([\s\S]*?)<\/P>/g)) {
    const inner = m[1]!;
    const lead = inner.match(/^\s*((?:\(\w{1,5}\)\s*(?:<I>[\s\S]*?<\/I>\s*)?)+)/);
    if (lead) {
      for (const [, lab] of lead[1]!.matchAll(/\((\w{1,5})\)/g)) {
        const prev1 = stack[0];
        let level: number;
        if (/^\d+$/.test(lab!)) level = 1;
        else if (ROMAN.test(lab!) && !(prev1 && lab!.length === 1 && prev1.charCodeAt(0) + 1 === lab!.charCodeAt(0))) level = 2;
        else if (/^[a-z]+$/.test(lab!)) level = 0;
        else if (/^[A-Z]+$/.test(lab!)) level = 3;
        else level = 4;
        stack.length = level;
        stack[level] = lab!;
      }
    }
    const text = strip(inner);
    if (text.length > 2) out.push({ heading, text, para: `${citation}${stack.filter(Boolean).map((s) => `(${s})`).join('')}` });
  }
  return out;
}

/** The one section element in an eCFR response, checked structurally: exactly one DIV8 (and no
 *  other element typed SECTION), whose N attribute and heading, with inline markup and entities
 *  removed, both name the requested section, and no heading inside it names another section.
 *  Only this element's content is used for passages. Anything else is a source mismatch. */
export function soleSection(xml: string, section: string): string {
  const fail = () => {
    throw new UpstreamError('source_mismatch', 'www.ecfr.gov');
  };
  const opens = [...xml.matchAll(/<DIV8\b([^>]*)>/gi)];
  if (opens.length !== 1 || (xml.match(/<\/DIV8\s*>/gi) ?? []).length !== 1) fail();
  if ((xml.match(/TYPE\s*=\s*"SECTION"/gi) ?? []).length > 1) fail();
  const open = opens[0]!;
  const start = open.index! + open[0].length;
  const inner = xml.slice(start, xml.search(/<\/DIV8\s*>/i));
  // The section element must carry a clean N attribute naming the section (markup inside a tag is refused).
  if (open[1]!.includes('<')) fail();
  const n = open[1]!.match(/\bN\s*=\s*"([^"<>]*)"/i)?.[1];
  // strip() normalizes the section sign to "Sec."; both forms are accepted.
  const norm = (s: string) => strip(s).replace(/^(?:§+|Secs?\.)\s*/, '').trim();
  if (n === undefined || norm(n) !== section) fail();
  const heads = [...inner.matchAll(/<HEAD>([\s\S]*?)<\/HEAD>/gi)].map((m) => strip(m[1]!));
  const named = (h: string) => h.match(/^(?:§+|Secs?\.)\s*(\d+\.[0-9A-Za-z-]+?)\.?(?=\s|$)/)?.[1];
  if (!heads.length || named(heads[0]!) !== section) fail();
  for (const h of heads) {
    const other = named(h);
    if (other && other !== section) fail();
  }
  return xml.slice(open.index!, start) + inner + '</DIV8>';
}

export async function get(ref: string, o: GetOptions, fetcher: Fetcher): Promise<RetrievedDoc> {
  const m = ref.match(CITATION_PATTERNS.cfr);
  if (!m || !TITLES.includes(m[1]!)) throw new Error('ref must be a section citation in Title 26 or 34, for example 34 CFR 685.203');
  const [, title, part, sec] = m;
  const titles = JSON.parse((await fetcher(`${API}/versioner/v1/titles.json`, { accept: 'application/json' })).body.toString('utf8'));
  const current = titles.titles.find((t: any) => String(t.number) === title)?.up_to_date_as_of as string;
  const asOf = o.as_of && o.as_of < current ? o.as_of : current;
  const notes: string[] = [];
  if (o.as_of && o.as_of > current) notes.push(`eCFR is current through ${current}; that date was used instead of the later as-of date requested.`);
  if (!sec) {
    const hits = await search({ terms: o.terms, citation: ref, limit: 10, as_of: asOf }, fetcher);
    return {
      source: 'ecfr', ref, title: `${ref} (part)`, publisher: PUBLISHER, official_url: `https://www.ecfr.gov/current/title-${title}/part-${part}`,
      source_type: 'codified_regulation', as_of: asOf, retrieved_at: new Date().toISOString(), content_sha256: '', evidence_status: 'retrieved_no_matching_passage',
      passages: [], attachments: [], notes: [...notes, 'A whole part is too large to return. Retrieve one of the related sections.'],
      related: hits.map((h) => ({ relation: 'section_in_part', source: 'ecfr', ref: h.ref, title: h.title, source_type: 'codified_regulation' })),
    };
  }
  const section = `${part}.${sec}`;
  const doc = await fetcher(`${API}/versioner/v1/full/${asOf}/title-${title}.xml?part=${part}&section=${section}`, { accept: 'application/xml', samePath: true });
  const xml = doc.body.toString('utf8');
  const sectionXml = soleSection(xml, section);
  const cite = `${title} CFR ${section}`;
  const blocks = ecfrBlocks(sectionXml, cite);
  if (/<img /i.test(xml)) notes.push('This section contains formulas or tables published as images. They are not included in the excerpts; check the official page.');
  let revision: string | undefined;
  try {
    const v = JSON.parse((await fetcher(`${API}/versioner/v1/versions/title-${title}.json?section=${section}`, { accept: 'application/json' })).body.toString('utf8'));
    const subs = (v.content_versions ?? []).filter((x: any) => x.substantive);
    const inForce = subs.filter((x: any) => x.date <= asOf).at(-1);
    const later = subs.filter((x: any) => x.date > asOf);
    if (inForce) revision = `version amended ${inForce.amendment_date}, in force on ${asOf}`;
    if (later.length) notes.push(`A later version of this section takes effect on ${later[0].date}. Retrieve with that as-of date to compare.`);
    const history = subs.slice(-5).map((x: any) => x.date).join(', ');
    if (history) notes.push(`Recent substantive amendment dates: ${history}.`);
  } catch {
    notes.push('Could not retrieve the amendment history for this section.');
  }
  const passages = pickPassages(blocks, o.terms, o.max_passages, (b: any) => `${b.para} (eCFR as of ${asOf})`);
  return {
    source: 'ecfr',
    ref: cite,
    title: `${cite} ${blocks[0]?.heading.replace(/^Sec\. \S+\s*/, '') ?? ''}`.trim(),
    publisher: PUBLISHER,
    official_url: `https://www.ecfr.gov/on/${asOf}/title-${title}/section-${section}`,
    source_type: 'codified_regulation',
    as_of: asOf,
    revision,
    citation: cite,
    retrieved_at: doc.retrievedAt,
    content_sha256: sha256(doc.body),
    evidence_status: passages.length ? 'retrieved' : 'retrieved_no_matching_passage',
    passages,
    related: [],
    attachments: [],
    notes,
  };
}
