// Web-standard (Request in, Response out) entry point for serverless hosts such as Vercel.
// Same tools and packets as stdio. Stateless: every POST /mcp gets a fresh server and
// transport, and nothing is kept between requests. No bodies, headers or addresses are logged.
//
// Serverless hosts cannot start Node with --permission, so the file-system sandbox of the
// stdio and Docker modes is not available here. What still holds: the egress guard is on
// before the first request, the bundled sources are hash-verified at load, and the function
// has no secrets, no database and no write path.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createServer } from './server.js';
import { egressAllowlist, initDiscovery } from './discovery/tools.js';
import { installEgressGuard } from './guard.js';
import { loadSources } from './sources.js';
import { loadTopics } from './crosswalk.js';
import { SERVER_VERSION } from './version.js';

/** Limits for a public endpoint. Exported so tests can assert them. */
export const WEB_LIMITS = {
  maxBodyBytes: 64 * 1024,
  ratePerMinute: Number(process.env.HECM_RATE_PER_MINUTE) || 60,
  maxConcurrent: 32,
} as const;

let ready = false;
function init(): void {
  if (ready) return;
  loadSources();
  loadTopics();
  initDiscovery();
  installEgressGuard(egressAllowlist());
  ready = true;
}

// Per-instance, in-memory rate limit. The key is the client address from the header named in
// HECM_CLIENT_IP_HEADER (on Vercel, x-real-ip, which the edge sets). It is never stored or logged.
const windows = new Map<string, { start: number; count: number }>();
function allow(key: string): boolean {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= 60_000) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) for (const [k, v] of windows) if (now - v.start >= 60_000) windows.delete(k);
    return true;
  }
  w.count += 1;
  return w.count <= WEB_LIMITS.ratePerMinute;
}

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version',
  'access-control-max-age': '600',
};
const BASE: Record<string, string> = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...CORS };

const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...BASE, ...extra } });
const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

async function readLimited(req: Request): Promise<Uint8Array | 'too_large'> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > WEB_LIMITS.maxBodyBytes) return 'too_large';
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > WEB_LIMITS.maxBodyBytes) {
      await reader.cancel();
      return 'too_large';
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

let active = 0;

/** Handles one request. Routes: GET /, GET /healthz, POST /mcp. */
export async function handle(req: Request): Promise<Response> {
  try {
    init();
    const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (path === '/healthz' && req.method === 'GET') return json(200, { ok: true, name: 'higher-ed-compliance-mcp', version: SERVER_VERSION });
    if (path === '/' && req.method === 'GET') {
      return json(200, { name: 'higher-ed-compliance-mcp', version: SERVER_VERSION, mcp_endpoint: '/mcp', transport: 'streamable-http', docs: 'https://github.com/tirath5u/higher-ed-compliance-mcp' });
    }
    if (path !== '/mcp') return json(404, { error: 'not found' });
    // Stateless server: no server-initiated stream (GET) and no session to end (DELETE).
    if (req.method !== 'POST') return json(405, rpcError(-32000, 'Method not allowed: use POST'), { allow: 'POST, OPTIONS' });
    const ipHeader = (process.env.HECM_CLIENT_IP_HEADER ?? '').toLowerCase();
    const key = (ipHeader && req.headers.get(ipHeader)?.split(',')[0]?.trim()) || 'unknown';
    if (!allow(key)) return json(429, rpcError(-32000, 'Too many requests'), { 'retry-after': '60' });
    if (active >= WEB_LIMITS.maxConcurrent) return json(503, rpcError(-32000, 'Server busy'), { 'retry-after': '5' });
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return json(415, rpcError(-32000, 'Content-Type must be application/json'));
    active += 1;
    try {
      const raw = await readLimited(req);
      if (raw === 'too_large') return json(413, rpcError(-32000, 'Request too large'));
      let body: unknown;
      try {
        body = JSON.parse(new TextDecoder().decode(raw));
      } catch {
        return json(400, rpcError(-32700, 'Parse error'));
      }
      const mcp = createServer();
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      try {
        await mcp.connect(transport);
        const res = await transport.handleRequest(req, { parsedBody: body });
        const headers = new Headers(res.headers);
        for (const [k, v] of Object.entries(BASE)) headers.set(k, v);
        const text = await res.text();
        return new Response(text || null, { status: res.status, headers });
      } finally {
        void transport.close();
        void mcp.close();
      }
    } finally {
      active -= 1;
    }
  } catch {
    return json(500, rpcError(-32603, 'Internal error'));
  }
}
