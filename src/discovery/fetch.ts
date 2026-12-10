// The only way discovery reaches the network. HTTPS to allowlisted official hosts only,
// redirects re-checked against the allowlist, size and time limits, and nothing logged.
// Requests carry only URLs built by the adapters from validated, public inputs.

export const OFFICIAL_HOSTS: readonly string[] = [
  'www.federalregister.gov',
  'www.ecfr.gov',
  'api.govinfo.gov',
  'www.govinfo.gov',
  'fsapartners.ed.gov',
  'www.irs.gov',
];

/** The only host a server-side API key is ever sent to. */
export const KEY_HOST = 'api.govinfo.gov';

export const FETCH_LIMITS = { timeoutMs: 15_000, maxBytes: 12 * 1024 * 1024, maxRedirects: 3 } as const;
const UA = 'higher-ed-compliance-mcp (+https://github.com/tirath5u/higher-ed-compliance-mcp)';

export type FetchFailure = 'host_not_allowed' | 'redirect_not_allowed' | 'timeout' | 'http_error' | 'too_large' | 'network_error' | 'key_missing' | 'credential_in_request' | 'credential_in_response' | 'source_mismatch';

export class UpstreamError extends Error {
  constructor(public readonly reason: FetchFailure, public readonly host: string, public readonly status?: number) {
    super(`upstream ${host} unavailable: ${reason}${status ? ` (${status})` : ''}`);
    this.name = 'UpstreamError';
  }
}

export interface FetchedDoc {
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
  retrievedAt: string;
}

/** sameDocument: the request is for one specific document, so a redirect to any other origin, path
 *  or query (api_key aside, on a keyed request only) is refused. */
export type Fetcher = (url: string, opts?: { apiKeyEnv?: string; accept?: string; method?: 'GET' | 'POST'; json?: unknown; sameDocument?: boolean }) => Promise<FetchedDoc>;

function hostOk(u: URL): boolean {
  return u.protocol === 'https:' && OFFICIAL_HOSTS.includes(u.hostname) && !u.username && !u.password && (u.port === '' || u.port === '443');
}

/** True when text carries the key, raw or under any number of percent-encodings. */
function carriesKey(text: string, key: string): boolean {
  if (!key) return false;
  let t = text;
  for (let i = 0; i < 8; i++) {
    if (t.includes(key) || t.toLowerCase().includes(key.toLowerCase())) return true;
    let next = t;
    try {
      next = decodeURIComponent(t);
    } catch {
      next = t.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    }
    if (next === t) return false;
    t = next;
  }
  return true;
}

/** The next hop of a credentialed same-origin redirect: refused if the path carries the key;
 *  otherwise query parameters and fragment that carry it are dropped and the key is added back
 *  only as api_key. */
function keyedHop(next: URL, key: string, host: string): URL {
  if (carriesKey(next.pathname, key)) throw new UpstreamError('redirect_not_allowed', host);
  const clean = new URL(next.origin + next.pathname);
  for (const [k, v] of next.searchParams) if (k !== 'api_key' && !carriesKey(k, key) && !carriesKey(v, key)) clean.searchParams.append(k, v);
  clean.searchParams.set('api_key', key);
  return clean;
}

/** True when a value bound for a result carries the key held in envName, in any encoding or case. */
export function exposesKey(value: unknown, envName: string): boolean {
  const key = process.env[envName] ?? '';
  return Boolean(key) && carriesKey(typeof value === 'string' ? value : JSON.stringify(value), key);
}

/** A returned URL: no api_key, no parameter or fragment carrying the key. */
function scrubUrl(u: URL, key: string): string {
  const clean = new URL(u);
  if (carriesKey(clean.pathname, key)) clean.pathname = '/';
  clean.searchParams.delete('api_key');
  for (const [k, v] of [...clean.searchParams]) if (carriesKey(k, key) || carriesKey(v, key)) clean.searchParams.delete(k);
  if (carriesKey(clean.hash, key)) clean.hash = '';
  return clean.toString();
}

/** What identifies the document a URL names: origin, path without trailing slashes, and every
 *  query parameter, grouped by name with each name's values kept in their original order (only the
 *  order of distinct names is ignored). api_key is left out only on a keyed request, where this
 *  fetcher sets it; on any other request it is part of the identity. The fragment is never sent. */
function documentId(u: URL, keyed: boolean): string {
  const groups = new Map<string, string[]>();
  for (const [k, v] of u.searchParams) {
    if (keyed && k === 'api_key') continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(v);
  }
  const q = [...groups].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
  return JSON.stringify([u.origin, u.pathname.replace(/\/+$/, ''), q]);
}

/** Fetches an official URL. An API key, when needed, is read from the server environment
 *  and added here, so it never appears in results, errors or logs. */
export const officialFetch: Fetcher = async (url, opts = {}) => {
  let target = new URL(url);
  if (!hostOk(target)) throw new UpstreamError('host_not_allowed', target.hostname);
  const key0 = opts.apiKeyEnv ? process.env[opts.apiKeyEnv] ?? '' : '';
  if (opts.apiKeyEnv) {
    if (target.hostname !== KEY_HOST) throw new UpstreamError('host_not_allowed', target.hostname);
    if (!key0) throw new UpstreamError('key_missing', target.hostname);
    // The first request gets the same checks as a redirect: no key in the path, none in any
    // other parameter, name, fragment or request body; the key goes only as api_key.
    try {
      target = keyedHop(target, key0, target.hostname);
    } catch {
      throw new UpstreamError('credential_in_request', target.hostname);
    }
    if (opts.json !== undefined && carriesKey(JSON.stringify(opts.json), key0)) throw new UpstreamError('credential_in_request', target.hostname);
  }
  const publicUrl = scrubUrl(target, key0);
  for (let hop = 0; hop <= FETCH_LIMITS.maxRedirects; hop++) {
    let res: Response;
    try {
      res = await fetch(target, {
        method: opts.method ?? 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_LIMITS.timeoutMs),
        headers: { 'user-agent': UA, accept: opts.accept ?? '*/*', ...(opts.json ? { 'content-type': 'application/json' } : {}) },
        body: opts.json ? JSON.stringify(opts.json) : undefined,
      });
    } catch (e) {
      throw new UpstreamError((e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network_error', target.hostname);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      const next = new URL(res.headers.get('location')!, target);
      if (!hostOk(next)) throw new UpstreamError('redirect_not_allowed', target.hostname);
      // A document request follows no redirect to a different document: the origin, the path (a
      // trailing slash aside) and the query (api_key aside on a keyed request) must stay the same, so text is
      // never returned under another ref.
      if (opts.sameDocument && documentId(next, Boolean(opts.apiKeyEnv)) !== documentId(target, Boolean(opts.apiKeyEnv))) throw new UpstreamError('source_mismatch', target.hostname);
      // A credentialed request follows no redirect that leaves the key host's origin, at any hop.
      if (opts.apiKeyEnv && next.origin !== target.origin) throw new UpstreamError('redirect_not_allowed', target.hostname);
      // A same-origin redirect on the key host carries the key only as api_key.
      target = opts.apiKeyEnv ? keyedHop(next, key0, target.hostname) : next;
      continue;
    }
    if (!res.ok) throw new UpstreamError('http_error', target.hostname, res.status);
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > FETCH_LIMITS.maxBytes) throw new UpstreamError('too_large', target.hostname);
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > FETCH_LIMITS.maxBytes) {
          await reader.cancel();
          throw new UpstreamError('too_large', target.hostname);
        }
        chunks.push(value);
      }
    }
    return { url: hop === 0 ? publicUrl : scrubUrl(target, key0), status: res.status, contentType: res.headers.get('content-type') ?? '', body: Buffer.concat(chunks), retrievedAt: new Date().toISOString() };
  }
  throw new UpstreamError('redirect_not_allowed', target.hostname);
};
