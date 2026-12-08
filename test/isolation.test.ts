import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { ROOT, MAIN, SANDBOX_FLAGS, canary, rpc, call } from './helpers.js';

const FSA = 'fsa.cod-50e-rollout';
const IRS = 'irs.iris-a2a-correction-vs-replacement';
let privDir: string;
let privFile: string;
const secret = canary();

beforeAll(() => {
  privDir = mkdtempSync(join(tmpdir(), 'hecm-private-'));
  privFile = join(privDir, 'private-notes.txt');
  writeFileSync(privFile, `synthetic private content ${secret}`);
});
afterAll(() => rmSync(privDir, { recursive: true, force: true }));

describe('public-only boundary (plan 4.3, Phase 4)', () => {
  it('fails closed without the permission model', () => {
    const r = spawnSync(process.execPath, [MAIN], { input: '', encoding: 'utf8', timeout: 10000 });
    expect(r.status).toBe(78);
    expect(r.stderr).toContain('refusing to start');
  });

  it('denies reading a synthetic private file and blocks outbound network in the sandbox', () => {
    const r = spawnSync(process.execPath, [...SANDBOX_FLAGS, join(ROOT, 'test/fixtures/probe-sandbox.mjs'), privFile], { encoding: 'utf8', timeout: 15000 });
    const out = JSON.parse(r.stdout);
    expect(out.private_read).toBe('ERR_ACCESS_DENIED');
    expect(out.sandbox_ok).toBe(true);
    expect(out.fetch).toBe('EgressBlockedError');
    expect(out.net).toBe('EgressBlockedError');
    expect(r.stdout).not.toContain(secret);
  });

  it('discovers only the public tools, each with a closed input schema', async () => {
    const r = await rpc([...SANDBOX_FLAGS, MAIN], [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]);
    const tools = r.responses.find((m) => m.id === 1).result.tools;
    expect(tools.map((t: any) => t.name)).toEqual(['fsa_trace', 'irs_trace']);
    for (const t of tools) {
      expect(t.inputSchema.additionalProperties).toBe(false);
      for (const [k, v] of Object.entries<any>(t.inputSchema.properties)) expect(['string', 'boolean'], k).toContain(v.type);
      for (const v of Object.values<any>(t.inputSchema.properties)) if (v.type === 'string') expect(v.enum?.length).toBeGreaterThan(0);
    }
    const init = r.responses.find((m) => m.id === 0).result;
    expect(init.capabilities.resources).toBeUndefined();
    expect(init.capabilities.prompts).toBeUndefined();
  });

  it('rejects paths, URLs, extra fields and private text without echoing them, with zero outbound traffic', async () => {
    const bad = [
      call(10, 'fsa_trace', { topic: privFile }),
      call(11, 'fsa_trace', { topic: 'https://example.com/' + secret }),
      call(12, 'fsa_trace', { topic: FSA, notes: secret }),
      call(13, 'irs_trace', { topic: IRS, ack_status: secret }),
      call(14, 'irs_trace', { topic: IRS, file: privFile }),
      call(15, 'private_lookup', { topic: FSA }),
      call(16, 'fsa_trace', { topic: FSA, award_year: '../../' + homedir() }),
    ];
    const good = [
      call(20, 'fsa_trace', { topic: FSA, award_year: '2026-27', document_kind: 'unsolicited_response' }),
      call(21, 'irs_trace', { topic: IRS, ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' }),
      call(22, 'irs_trace', { topic: IRS, ack_status: 'Accepted', original_intake: 'FIRE', record_issue: 'incorrect_amounts' }),
    ];
    const r = await rpc([...SANDBOX_FLAGS, '--require', join(ROOT, 'test/fixtures/capture.cjs'), MAIN], [...bad, ...good], 3500);
    for (const id of [10, 11, 12, 13, 14, 15, 16]) {
      const m = r.responses.find((x) => x.id === id);
      expect(m?.result?.isError, `id ${id}`).toBe(true);
    }
    for (const id of [20, 21, 22]) {
      const m = r.responses.find((x) => x.id === id);
      expect(m?.result?.isError, `id ${id}`).toBeFalsy();
      expect(m.result.structuredContent.integrity.all_evidence_verified).toBe(true);
    }
    const everything = JSON.stringify(r.responses) + r.stderr;
    expect(everything).not.toContain(secret);
    expect(everything).not.toContain(privDir);
    expect(everything.toLowerCase()).not.toContain(homedir().toLowerCase().replace(/\\/g, '\\\\'));
    const cap = r.stderr.match(/EGRESS-CAPTURE (.*)/);
    expect(cap, 'capture hook did not report').not.toBeNull();
    expect(JSON.parse(cap![1]!)).toEqual([]);
  });
});
