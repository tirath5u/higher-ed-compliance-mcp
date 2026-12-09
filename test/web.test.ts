// The serverless (Web-standard Request/Response) entry point used for the free hosted endpoint:
// same answers as stdio, the egress guard on, and the same public-endpoint limits as http.ts.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, canary } from './helpers.js';

const secret = canary();
const r = spawnSync(process.execPath, [join(ROOT, 'test/fixtures/web-probe.mjs')], {
  encoding: 'utf8',
  timeout: 60000,
  env: { ...process.env, CANARY: secret, HECM_CLIENT_IP_HEADER: 'x-real-ip', HECM_RATE_PER_MINUTE: '40' },
});
const out = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}');

describe('hosted web handler', () => {
  it('runs cleanly and logs nothing', () => {
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
  });
  it('serves health and index', () => {
    expect(out.health).toEqual({ status: 200, body: { ok: true, name: 'higher-ed-compliance-mcp', version: expect.any(String) } });
    expect(out.index).toMatchObject({ mcp_endpoint: '/mcp', transport: 'streamable-http' });
  });
  it('answers initialize, tools/list and both tools', () => {
    expect(out.init.name).toBe('higher-ed-compliance-mcp');
    expect(out.tools).toEqual(['fsa_trace', 'irs_trace']);
    expect(out.irsFindings).toBeGreaterThan(0);
    expect(out.fsaFindings).toBeGreaterThan(0);
  });
  it('does not echo free text back', () => {
    expect(out.canaryEchoed).toBe(false);
  });
  it('sets public-endpoint headers', () => {
    expect(out.headers).toEqual({ cors: '*', cache: 'no-store', nosniff: 'nosniff' });
  });
  it('rejects bad requests with the right status', () => {
    expect([out.get405, out.notFound, out.options, out.wrongType, out.tooLarge, out.parseError]).toEqual([405, 404, 204, 415, 413, 400]);
  });
  it('blocks outbound network once serving', () => {
    expect(out.fetch).toBe('EgressBlockedError');
  });
  it('rate limits one client address', () => {
    expect(out.limits.ratePerMinute).toBe(40);
    expect(out.rate).toEqual({ first: 400, last: 429 });
  });
});
