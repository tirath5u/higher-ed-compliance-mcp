// Streamable HTTP entry point for the hosted server. Same tools, same packets and the same
// fail-closed sandbox as stdio. Stateless: every POST /mcp gets a fresh server and transport,
// and nothing is kept between requests. No request bodies, headers or addresses are logged.
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer } from './server.js';
import { egressAllowlist, initDiscovery } from './discovery/tools.js';
import { installEgressGuard, sandboxOk, sandboxReport } from './guard.js';
import { loadSources } from './sources.js';
import { loadTopics } from './crosswalk.js';
import { SERVER_VERSION } from './version.js';

/** Limits for a public endpoint. Exported so tests can assert them. */
export const HTTP_LIMITS = {
  maxBodyBytes: 64 * 1024,
  ratePerMinute: Number(process.env.HECM_RATE_PER_MINUTE) || 60,
  maxConcurrent: 32,
  requestTimeoutMs: 15_000,
} as const;

const report = sandboxReport();
if (!sandboxOk(report)) {
  process.stderr.write(`higher-ed-compliance-mcp: refusing to start, sandbox not enforced: ${JSON.stringify(report)}\n`);
  process.exit(78);
}
loadSources();
loadTopics();

// The client address comes from the proxy header named in HECM_CLIENT_IP_HEADER (for example
// x-real-ip or x-forwarded-for behind a reverse proxy) and is used only, in memory, for rate limiting.
const ipHeader = (process.env.HECM_CLIENT_IP_HEADER ?? '').toLowerCase();
const clientKey = (req: IncomingMessage) => {
  const h = ipHeader ? req.headers[ipHeader] : undefined;
  return (Array.isArray(h) ? h[0] : h) || req.socket.remoteAddress || 'unknown';
};
const windows = new Map<string, { start: number; count: number }>();
const allow = (key: string) => {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= 60_000) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) for (const [k, v] of windows) if (now - v.start >= 60_000) windows.delete(k);
    return true;
  }
  w.count += 1;
  return w.count <= HTTP_LIMITS.ratePerMinute;
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version',
  'access-control-max-age': '600',
};
const send = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...CORS, ...extra });
  res.end(JSON.stringify(body));
};
const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null });

function readBody(req: IncomingMessage): Promise<Buffer | 'too_large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > HTTP_LIMITS.maxBodyBytes) {
        req.removeAllListeners('data');
        req.resume();
        resolve('too_large');
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

let active = 0;
const server = createHttpServer(async (req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  try {
    if (req.method === 'OPTIONS') return void res.writeHead(204, CORS).end();
    if (path === '/healthz' && req.method === 'GET') return send(res, 200, { ok: true, name: 'higher-ed-compliance-mcp', version: SERVER_VERSION });
    if (path === '/' && req.method === 'GET') {
      return send(res, 200, { name: 'higher-ed-compliance-mcp', version: SERVER_VERSION, mcp_endpoint: '/mcp', transport: 'streamable-http', docs: 'https://github.com/tirath5u/higher-ed-compliance-mcp' });
    }
    if (path !== '/mcp') return send(res, 404, { error: 'not found' });
    // Stateless server: no server-initiated stream (GET) and no session to end (DELETE).
    if (req.method !== 'POST') return send(res, 405, rpcError(-32000, 'Method not allowed: use POST'), { allow: 'POST, OPTIONS' });
    if (!allow(clientKey(req))) return send(res, 429, rpcError(-32000, 'Too many requests'), { 'retry-after': '60' });
    if (active >= HTTP_LIMITS.maxConcurrent) return send(res, 503, rpcError(-32000, 'Server busy'), { 'retry-after': '5' });
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return send(res, 415, rpcError(-32000, 'Content-Type must be application/json'));
    active += 1;
    res.on('close', () => { active -= 1; });
    const raw = await readBody(req);
    if (raw === 'too_large') return send(res, 413, rpcError(-32000, 'Request too large'));
    let body: unknown;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      return send(res, 400, rpcError(-32700, 'Parse error'));
    }
    const mcp = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    res.setHeader('cache-control', 'no-store');
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch {
    if (!res.headersSent) send(res, 500, rpcError(-32603, 'Internal error'));
    else res.end();
  }
});
server.requestTimeout = HTTP_LIMITS.requestTimeoutMs;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;

const port = Number(process.env.PORT) || 8080;
// The guard is on before the socket opens. listen() with no host binds all interfaces without a
// DNS lookup (the guard refuses lookups); inbound connections are not egress.
initDiscovery();
installEgressGuard(egressAllowlist());
server.listen(port, () => {
  process.stderr.write(`higher-ed-compliance-mcp: ready (streamable-http on port ${port}, sandboxed, ${egressAllowlist().length ? 'egress limited to official hosts' : 'egress blocked'})\n`);
});
