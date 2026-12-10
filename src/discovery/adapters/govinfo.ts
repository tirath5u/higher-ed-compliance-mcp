// GovInfo (api.govinfo.gov). Needs an api.data.gov key, read on the server from
// GOVINFO_API_KEY. The key is never returned, logged or sent anywhere but api.govinfo.gov.
import { UpstreamError, exposesKey, type Fetcher } from '../fetch.js';
import type { GetOptions, RetrievedDoc, SearchFilters, SearchHit, SourceType } from '../types.js';
import { pickPassages, sha256, decode, type Block } from '../text.js';
import { frBlocks } from './federal-register.js';
import { normalize } from '../../normalize.js';

const API = 'https://api.govinfo.gov';
const PUBLISHER = 'U.S. Government Publishing Office (GovInfo)';
export const GOVINFO_KEY_ENV = 'GOVINFO_API_KEY';
const COLLECTIONS = ['FR', 'CFR', 'PLAW', 'USCODE', 'STATUTE'];
/** A package ID, or package ID/granule ID. No segment may be "." or "..", contain "..", or start or
 *  end with a dot, so a ref can never resolve to a parent or sibling path. Shared by search and retrieval. */
export const GOVINFO_REF = /^(?!.*\.\.)(?!.*\.(?:\/|$))(?!.*\/\.)(?!.*-\.)[A-Z]{2,10}-[A-Za-z0-9.\-]{1,60}(\/[A-Za-z0-9.\-]{1,80})?$/;

const typeOf = (c: string): SourceType => (c === 'CFR' ? 'codified_regulation' : c === 'PLAW' || c === 'USCODE' || c === 'STATUTE' ? 'statute_or_public_law' : 'other_official');

const detailsUrl = (ref: string) => `https://www.govinfo.gov/app/details/${ref}`;

/** A GovInfo result is withheld whole if any field would carry the server's key. */
function guard<T>(result: T): T {
  if (exposesKey(result, GOVINFO_KEY_ENV)) throw new UpstreamError('credential_in_response', 'api.govinfo.gov');
  return result;
}

export async function search(f: SearchFilters, fetcher: Fetcher): Promise<SearchHit[]> {
  const parts = [`collection:(${COLLECTIONS.join(' OR ')})`];
  for (const t of f.terms) parts.push(t.includes(' ') ? `"${t}"` : t);
  if (f.citation) parts.push(`"${f.citation}"`);
  if (f.date_from || f.date_to) parts.push(`publishdate:range(${f.date_from ?? '1994-01-01'},${f.date_to ?? '2099-12-31'})`);
  const body = { query: parts.join(' AND '), pageSize: f.limit, offsetMark: '*', sorts: [{ field: 'score', sortOrder: 'DESC' }] };
  const r = await fetcher(`${API}/search`, { method: 'POST', json: body, apiKeyEnv: GOVINFO_KEY_ENV, accept: 'application/json' });
  const j = JSON.parse(r.body.toString('utf8'));
  // Refs come from API metadata: only well-formed ones are kept, and URLs are built from them.
  const rows = (j.results ?? []).map((x: any) => ({ x, ref: x.granuleId ? `${x.packageId}/${x.granuleId}` : String(x.packageId ?? '') })).filter(({ ref }: { ref: string }) => GOVINFO_REF.test(ref));
  return guard(rows.map(({ x, ref }: { x: any; ref: string }): SearchHit => ({
    source: 'govinfo',
    ref,
    title: x.title,
    publisher: PUBLISHER,
    official_url: detailsUrl(ref),
    source_type: typeOf(x.collectionCode),
    publication_date: x.dateIssued,
    revision: x.lastModified ? `GovInfo record modified ${x.lastModified.slice(0, 10)}` : undefined,
    evidence_status: 'search_hit',
  })));
}

export async function get(ref: string, o: GetOptions, fetcher: Fetcher): Promise<RetrievedDoc> {
  if (!GOVINFO_REF.test(ref)) throw new Error('ref must be a GovInfo package ID, or package ID/granule ID, from search_public_sources');
  const [pkg, gran] = ref.split('/');
  const sumUrl = gran ? `${API}/packages/${pkg}/granules/${gran}/summary` : `${API}/packages/${pkg}/summary`;
  const s = JSON.parse((await fetcher(sumUrl, { apiKeyEnv: GOVINFO_KEY_ENV, accept: 'application/json', sameDocument: true })).body.toString('utf8'));
  // The text rendition is fetched from the URL this ref implies, never from a link in the metadata.
  const base = gran ? `${API}/packages/${pkg}/granules/${gran}` : `${API}/packages/${pkg}`;
  const link: string | undefined = s.download?.txtLink || s.download?.htmLink ? `${base}/htm` : undefined;
  const notes: string[] = [];
  let blocks: Block[] = [];
  let hash = '';
  let retrievedAt = new Date().toISOString();
  if (link) {
    const d = await fetcher(link, { apiKeyEnv: GOVINFO_KEY_ENV, accept: 'text/html', sameDocument: true });
    hash = sha256(d.body);
    retrievedAt = d.retrievedAt;
    const raw = d.body.toString('utf8');
    blocks = /\[\[Page \d+\]\]/.test(raw)
      ? frBlocks(raw)
      : decode(raw.replace(/<[^>]+>/g, '')).split(/\n\s*\n/).map((t) => ({ heading: '', text: normalize(t) })).filter((b) => b.text.length > 40);
  } else notes.push('GovInfo offers no text rendition for this item; only its summary was retrieved.');
  const pin = (b: any, i: number) => (b.page ? `${s.citation ?? pkg} page ${b.page}${b.heading ? `, ${b.heading}` : ''}` : `${s.citation ?? ref}, paragraph ${i + 1}`);
  const passages = pickPassages(blocks, o.terms, o.max_passages, pin);
  return guard({
    source: 'govinfo' as const,
    ref,
    title: s.title,
    publisher: PUBLISHER,
    official_url: detailsUrl(ref),
    source_type: s.granuleClass === 'RULE' ? 'final_rule' : s.granuleClass === 'PRORULE' ? 'proposed_rule' : s.granuleClass === 'NOTICE' ? 'notice' : typeOf(s.collectionCode),
    publication_date: s.dateIssued,
    citation: s.citation ?? undefined,
    revision: s.lastModified ? `GovInfo record modified ${String(s.lastModified).slice(0, 10)}` : undefined,
    retrieved_at: retrievedAt,
    content_sha256: hash,
    evidence_status: passages.length ? 'retrieved' : 'retrieved_no_matching_passage',
    passages,
    related: s.granuleClass && pkg!.startsWith('FR-') && gran ? [{ relation: 'same_document_on_federalregister_gov', source: 'federal_register', ref: gran }] : [],
    attachments: [],
    notes,
  } satisfies RetrievedDoc);
}
