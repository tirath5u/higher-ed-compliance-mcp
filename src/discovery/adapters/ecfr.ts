// eCFR (ecfr.gov API, no key): current and point-in-time codified regulations, with the
// amendment history of a section so an as-of answer can say which version it read.
import { UpstreamError, type Fetcher } from '../fetch.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit } from '../types.js';
import { decode, pickPassages, sha256, type Block } from '../text.js';
import { normalize } from '../../normalize.js';
import { CITATION_PATTERNS } from '../vocab.js';
import { attr, canonical, elements, parseXml, textOf, type XmlElement, type XmlNode } from '../xml.js';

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

/** Every section number a heading-like text names, when the text opens with a section reference:
 *  "§ 685.204", "§§ 685.203, 685.204 and 685.205", "§§ 685.203 and § 685.204", "Sec. 685.204(a)".
 *  A separator may be followed by another section sign or "Sec.". Each number in the opening
 *  list is returned, paragraph designations dropped. Text that does not open this way names none. */
export function namedSections(text: string): string[] {
  let rest = strip(text).trim();
  const opener = rest.match(/^(?:(?:§|Secs?\.)\s*)+/i);
  if (!opener) return [];
  rest = rest.slice(opener[0].length);
  const out: string[] = [];
  for (;;) {
    const m = rest.match(/^(\d+\.[0-9A-Za-z]+(?:-[0-9A-Za-z]+)*)(?:\([0-9A-Za-z]{1,5}\))*(?=[\s,;:.]|$)/);
    if (!m) break;
    out.push(m[1]!);
    rest = rest.slice(m[0].length);
    // A separator, a repeated section sign or "Sec." (as in "§§ 685.203 and § 685.204"), or both.
    const sep = rest.match(/^\.?\s*((?:,|;|\band\b|\bor\b|\bthrough\b|\bto\b)\s*(?:\band\b\s*)?)?((?:(?:§|Secs?\.)\s*)*)/i);
    if (!sep || (!sep[1] && !sep[2]) || !/^\d/.test(rest.slice(sep[0].length))) break;
    rest = rest.slice(sep[0].length);
  }
  return out;
}

/** Whether any object in a JSON text (already known to parse) names the same key twice. Keys are
 *  compared after decoding, so an escaped spelling of a key counts as the same key. */
export function repeatsKey(json: string): boolean {
  const stack: { keys: Set<string> | null; expectKey: boolean }[] = [];
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    const top = stack[stack.length - 1];
    if (c === '{') stack.push({ keys: new Set(), expectKey: true });
    else if (c === '[') stack.push({ keys: null, expectKey: false });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && top?.keys) top.expectKey = true;
    else if (c === ':' && top?.keys) top.expectKey = false;
    else if (c === '"') {
      let j = i + 1;
      while (json[j] !== '"') j += json[j] === '\\' ? 2 : 1;
      if (top?.keys && top.expectKey) {
        const key = JSON.parse(json.slice(i, j + 1)) as string;
        if (top.keys.has(key)) return true;
        top.keys.add(key);
      }
      i = j;
    }
  }
  return false;
}

/** The one section element in an eCFR response, checked on a parsed XML tree. The response must be
 *  well-formed XML. Exactly one element in it may be a section (a DIV8 element, or any element whose
 *  TYPE is SECTION in any quoting or case), and it must be a DIV8 whose N attribute names the
 *  requested section. Its hierarchy metadata, when present, must have both a citation and a path,
 *  must not name any key twice, and both fields must name the requested title and section. The path must be exactly
 *  /on/<date>/title-<title>/section-<section>, where the date is eCFR's placeholder or the date
 *  requested. Section references are matched in any letter case (§, Sec., sec.). Inside it: no element may be another DIV level or
 *  carry an N attribute or hierarchy metadata; the first HEAD must name the section and nothing
 *  else; and no element (whatever its tag) and no bare text in the section may open with a section
 *  reference that names any other section, every number in a plural reference included. The one
 *  exception is a Title 26 table-of-contents section (number ending -0), whose content lists other
 *  sections: there only HEAD and HED elements are checked. All of this is checked before any
 *  passage is taken. Passages come only from a canonical copy of that element (attributes
 *  dropped). Anything else is a source mismatch. */
export function soleSection(xml: string, section: string, title: string, asOf: string): string {
  const fail = (): never => {
    throw new UpstreamError('source_mismatch', 'www.ecfr.gov');
  };
  // An attribute given twice in different letter case has no single value: a mismatch.
  const at = (e: XmlElement, name: string): string | undefined => {
    try {
      return attr(e, name);
    } catch {
      return fail();
    }
  };
  let tree: XmlNode[] = [];
  try {
    tree = parseXml(xml);
  } catch {
    fail();
  }
  const isSection = (e: XmlElement) => e.tag.toUpperCase() === 'DIV8' || (at(e, 'TYPE') ?? '').trim().toUpperCase() === 'SECTION';
  const sections = [...elements(tree)].filter(isSection);
  if (sections.length !== 1) fail();
  const sec = sections[0]!;
  if (sec.tag !== 'DIV8') fail();
  // strip() normalizes the section sign to "Sec."; both forms are accepted.
  const norm = (s: string) => strip(s).replace(/^(?:(?:§|Secs?\.)\s*)+/i, '').trim();
  const n = at(sec, 'N');
  if (n === undefined || norm(n) !== section) fail();
  const meta = at(sec, 'hierarchy_metadata');
  if (meta !== undefined) {
    let m: any;
    try {
      m = JSON.parse(meta);
    } catch {
      fail();
    }
    // JSON.parse keeps the last of two equal keys; metadata that names a key twice has no single value.
    if (repeatsKey(meta)) fail();
    const cite = m?.citation;
    const path = m?.path;
    // When metadata is present, both fields are required and both must match.
    if (typeof cite !== 'string' || cite !== `${title} CFR ${section}`) fail();
    // eCFR writes the path's date as a placeholder; a real date must be the date requested.
    const tail = `/title-${title}/section-${section}`;
    if (typeof path !== 'string' || (path !== `/on/_SUBSTITUTE_DATE_${tail}` && path !== `/on/${asOf}${tail}`)) fail();
  }
  const inside = [...elements(sec.children)];
  if (inside.some((e) => /^DIV\d+$/i.test(e.tag) || at(e, 'N') !== undefined || at(e, 'hierarchy_metadata') !== undefined)) fail();
  const first = inside.find((e) => e.tag.toUpperCase() === 'HEAD');
  const firstNames = first ? namedSections(textOf(first)) : [];
  if (!firstNames.length || firstNames.some((s) => s !== section)) fail();
  // Headings (HEAD, HED) never name another section. In a Title 26 table-of-contents section,
  // listing other sections is the content itself; in every other section, no element and no
  // bare text directly in the section may open with a reference naming another section.
  const heads = inside.filter((e) => /^(?:HEAD|HED)$/i.test(e.tag)).map(textOf);
  const toc = title === '26' && /-0$/.test(section);
  const opening = toc ? heads : [...inside.map(textOf), ...sec.children.filter((x): x is string => typeof x === 'string')];
  for (const t of opening) if (namedSections(t).some((s) => s !== section)) fail();
  return canonical(sec);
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
  const doc = await fetcher(`${API}/versioner/v1/full/${asOf}/title-${title}.xml?part=${part}&section=${section}`, { accept: 'application/xml', sameDocument: true });
  const xml = doc.body.toString('utf8');
  const sectionXml = soleSection(xml, section, title!, asOf);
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
