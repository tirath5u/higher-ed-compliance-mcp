// The hosted (Streamable HTTP) entry point: same answers as stdio, the same fail-closed
// sandbox, and the limits a public endpoint needs.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { ROOT, canary } from './helpers.js';

const freePort = () => new Promise<number>((resolve) => {
  const s = createServer();
  s.listen(0, () => {
    const p = (s.address() as { port: number }).port;
    s.close(() => resolve(p));
  });
});

let child: ChildProcess;
let base = '';
let stderr = '';
const HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const rpc = (body: unknown, headers: Record<string, string> = HEADERS) => fetch(`${base}/mcp`, { method: 'POST', headers, body: JSON.stringify(body) });
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } };
const call = (id: number, name: string, args: Record<string, unknown>) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

beforeAll(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [join(ROOT, 'bin/launch-http.mjs')], { env: { ...process.env, PORT: String(port), HECM_RATE_PER_MINUTE: '40' } });
  child.stderr!.on('data', (d) => { stderr += d; });
  for (let i = 0; i < 100 && !stderr.includes('ready'); i++) await new Promise((r) => setTimeout(r, 100));
}, 20000);
afterAll(() => { child?.kill(); });

describe('hosted HTTP server', () => {
  it('starts sandboxed with the egress guard on', () => {
    expect(stderr).toMatch(/ready \(streamable-http on port \d+, sandboxed, egress blocked\)/);
  });

  it('refuses to start without the sandbox (exit 78)', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'dist/http.js')], { encoding: 'utf8', timeout: 15000, env: { ...process.env, PORT: '0' } });
    expect(r.status).toBe(78);
    expect(r.stderr).toMatch(/refusing to start/);
  });

  it('health and index endpoints', async () => {
    expect(await (await fetch(`${base}/healthz`)).json()).toMatchObject({ ok: true, name: 'higher-ed-compliance-mcp' });
    expect(await (await fetch(`${base}/`)).json()).toMatchObject({ mcp_endpoint: '/mcp', transport: 'streamable-http' });
  });

  it('initialize, tools/list and both tools answer as over stdio', async () => {
    const init = await (await rpc(INIT)).json();
    expect(init.result.serverInfo.name).toBe('higher-ed-compliance-mcp');
    const list = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    expect(list.result.tools.map((t: any) => t.name)).toEqual(['fsa_trace', 'irs_trace']);
    const irs = JSON.parse((await (await rpc(call(3, 'irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement', ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' }))).json()).result.content[0].text);
    expect(irs.determination.outcome).toBe('replace_rejected_submissions');
    expect(irs.integrity.all_evidence_verified).toBe(true);
    const fsa = JSON.parse((await (await rpc(call(4, 'fsa_trace', { topic: 'fsa.cod-50e-rollout', award_year: '2026-27', document_kind: 'unsolicited_response' }))).json()).result.content[0].text);
    expect(fsa.determination.outcome).toBe('response_in_5.0e_all_years');
  });

  it('rejects free text without echoing it', async () => {
    const secret = canary();
    const r = await (await rpc(call(5, 'irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement', notes: secret }))).json();
    expect(r.result.isError).toBe(true);
    expect(JSON.stringify(r)).not.toContain(secret);
  });

  it('enforces method, path, content type, size and JSON limits', async () => {
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await rpc(INIT, { 'content-type': 'text/plain', accept: HEADERS.accept })).status).toBe(415);
    const big = await fetch(`${base}/mcp`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ pad: 'x'.repeat(70 * 1024) }) });
    expect(big.status).toBe(413);
    const bad = await fetch(`${base}/mcp`, { method: 'POST', headers: HEADERS, body: '{not json' });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32700);
    expect((await fetch(`${base}/mcp`, { method: 'OPTIONS' })).headers.get('access-control-allow-origin')).toBe('*');
  });

  it('rate limits each client and says when to retry', async () => {
    let limited: Response | undefined;
    for (let i = 0; i < 45 && !limited; i++) {
      const r = await fetch(`${base}/mcp`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ jsonrpc: '2.0', id: 100 + i, method: 'tools/list' }) });
      if (r.status === 429) limited = r;
      else await r.text();
    }
    expect(limited?.status).toBe(429);
    expect(limited?.headers.get('retry-after')).toBe('60');
  });

  it('logs nothing about requests', () => {
    // Only the start-up line is ever written.
    expect(stderr.trim().split('\n')).toHaveLength(1);
  });
});
