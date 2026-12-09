// The indexed tier: the hash-verified snapshots bundled in the package (COD 5.0e and 5.0d
// XSDs, the COD 5.0e posting, IRS Pub 5718, the FIRE transition page, 26 CFR 301.6011-2).
// Works offline. PDF pinpoints name the PDF page; XSD pinpoints name the line and element path.
import { loadSources, elementPath, type LoadedSource } from '../../sources.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit, SourceType } from '../types.js';
import { pickPassages, score, sha256, type Block } from '../text.js';
import { registerVocabulary } from '../vocab.js';

const typeOf = (s: LoadedSource): SourceType => {
  if (s.meta.format === 'xml') return 'schema';
  if (s.meta.id.startsWith('ecfr.')) return 'codified_regulation';
  if (s.meta.id === 'irs.p5718') return 'irs_publication';
  if (s.meta.id.startsWith('irs.')) return 'irs_web_page';
  return 'technical_reference';
};

/** XSD element and type names become searchable public words (for example enrollmentintensity). */
export function registerSchemaNames(): void {
  const names = new Set<string>();
  for (const s of loadSources().values()) {
    if (s.meta.format !== 'xml' || !s.raw) continue;
    for (const m of s.raw.matchAll(/\bname="([A-Za-z][A-Za-z0-9]{2,60})"/g)) names.add(m[1]!.toLowerCase());
  }
  registerVocabulary(names);
}

function blocksOf(s: LoadedSource): (Block & { pin: string })[] {
  if (s.meta.format === 'xml' && s.rawLines && s.raw) {
    const out: (Block & { pin: string })[] = [];
    let offset = 0;
    s.rawLines.forEach((line, i) => {
      if (/<xsd?:(element|complexType|simpleType|enumeration)\b|<xsd?:documentation>/.test(line)) {
        const ctx = s.rawLines!.slice(i, i + 4).join(' ').replace(/\s+/g, ' ').trim();
        out.push({ heading: '', text: ctx, pin: `${s.meta.title}, line ${i + 1}, ${elementPath(s.raw!, offset + line.search(/</) + 1)}` });
      }
      offset += line.length + 1;
    });
    return out;
  }
  const out: (Block & { pin: string })[] = [];
  s.pages.forEach((page, pi) => {
    const sentences = page.split(/(?<=[.:;])\s+(?=[A-Z(])/);
    let buf = '';
    for (const sen of sentences) {
      buf = buf ? `${buf} ${sen}` : sen;
      if (buf.length > 450) {
        out.push({ heading: '', text: buf, pin: s.meta.format === 'pdf' ? `${s.meta.title}, PDF page ${pi + 1}` : `${s.meta.title}` });
        buf = '';
      }
    }
    if (buf.length > 40) out.push({ heading: '', text: buf, pin: s.meta.format === 'pdf' ? `${s.meta.title}, PDF page ${pi + 1}` : `${s.meta.title}` });
  });
  return out;
}

export function search(f: SearchFilters): SearchHit[] {
  const hits: (SearchHit & { s: number })[] = [];
  for (const s of loadSources().values()) {
    const blocks = blocksOf(s);
    const best = Math.max(0, ...blocks.map((b) => score(b.text, f.terms)));
    const sc = f.terms.length ? best + score(s.meta.title, f.terms) : 1;
    if (f.terms.length && sc < 1) continue;
    hits.push({ s: sc, source: 'bundled_snapshots', ref: s.meta.id, title: s.meta.title, publisher: s.meta.publisher, official_url: s.meta.url, source_type: typeOf(s), publication_date: s.meta.published, revision: s.meta.revision, evidence_status: 'search_hit' });
  }
  return hits.sort((a, b) => b.s - a.s).slice(0, f.limit).map(({ s: _s, ...h }) => h);
}

export function get(ref: string, o: GetOptions): RetrievedDoc {
  const s = loadSources().get(ref);
  if (!s) throw new Error(`ref must be one of: ${[...loadSources().keys()].join(', ')}`);
  const notes: string[] = [`Bundled snapshot retrieved ${s.meta.retrieved}. Check the official link for a newer revision.`];
  if (!s.verified) notes.push('The bundled snapshot failed its hash check. Do not cite it.');
  const passages = s.verified ? pickPassages(blocksOf(s), o.terms, o.max_passages, (b: any) => b.pin) : [];
  return {
    source: 'bundled_snapshots',
    ref,
    title: s.meta.title,
    publisher: s.meta.publisher,
    official_url: s.meta.url,
    source_type: typeOf(s),
    publication_date: s.meta.published,
    revision: s.meta.revision,
    retrieved_at: `${s.meta.retrieved}T00:00:00Z`,
    content_sha256: sha256(s.pages.join('\f')),
    evidence_status: passages.length ? 'retrieved' : 'retrieved_no_matching_passage',
    passages,
    related: [],
    attachments: [],
    notes,
  };
}
