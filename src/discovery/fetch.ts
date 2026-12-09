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

export type FetchFailure = 'host_not_allowed' | 'redirect_not_allowed' | 'timeout' | 'http_error' | 'too_large' | 'network_error' | 'key_missing';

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

export type Fetcher = (url: string, opts?: { apiKeyEnv?: string; accept?: string; method?: 'GET' | 'POST'; json?: unknown }) => Promise<FetchedDoc>;

function hostOk(u: URL): boolean {
  return u.protocol === 'https:' && OFFICIAL_HOSTS.includes(u.hostname) && !u.username && !u.password && (u.port === '' || u.port === '443');
}

/** Fetches an official URL. An API key, when needed, is read from the server environment
 *  and added here, so it never appears in results, errors or logs. */
export const officialFetch: Fetcher = async (url, opts = {}) => {
  let target = new URL(url);
  if (!hostOk(target)) throw new UpstreamError('host_not_allowed', target.hostname);
  const publicUrl = target.toString();
  if (opts.apiKeyEnv) {
    if (target.hostname !== KEY_HOST) throw new UpstreamError('host_not_allowed', target.hostname);
    const key = process.env[opts.apiKeyEnv];
    if (!key) throw new UpstreamError('key_missing', target.hostname);
    target.searchParams.set('api_key', key);
  }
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
      // The key goes only to the GovInfo API host, even if a redirect location carries it on.
      if (next.hostname !== KEY_HOST) next.searchParams.delete('api_key');
      else if (opts.apiKeyEnv && process.env[opts.apiKeyEnv] && !next.searchParams.has('api_key')) next.searchParams.set('api_key', process.env[opts.apiKeyEnv]!);
      target = next;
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
    const clean = new URL(target);
    clean.searchParams.delete('api_key');
    return { url: hop === 0 ? publicUrl : clean.toString(), status: res.status, contentType: res.headers.get('content-type') ?? '', body: Buffer.concat(chunks), retrievedAt: new Date().toISOString() };
  }
  throw new UpstreamError('redirect_not_allowed', target.hostname);
};
