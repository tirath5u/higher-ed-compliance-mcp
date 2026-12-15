#!/usr/bin/env node
// Runs the containerized server with synthetic inputs only and checks isolation.
// No published ports, no volumes, no network. Usage: node scripts/docker-check.mjs <image>
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const image = process.argv[2];
if (!image) { console.error('usage: docker-check.mjs <image>'); process.exit(2); }
const RUN = ['run', '--rm', '-i', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '64', '--memory', '256m', '--tmpfs', '/tmp:rw,noexec,nosuid,size=16m', image];
const canary = 'HECM' + '-CANARY-' + randomBytes(8).toString('hex');
const msgs = [
  { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'docker-check', version: '0' } } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'irs_trace', arguments: { topic: 'irs.iris-a2a-correction-vs-replacement', ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' } } },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: 'fsa.cod-50e-rollout', award_year: '2026-27', document_kind: 'unsolicited_response' } } },
  { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: '/etc/passwd', notes: canary } } },
  { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: 'fsa.loan-limit-exception', borrower: 'parent_plus_for_dependent', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, left_program: false, time_to_credential_remaining: true } } },
];
const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

const inspect = JSON.parse(execFileSync('docker', ['image', 'inspect', image], { encoding: 'utf8' }))[0];
check('image exposes no ports', !inspect.Config.ExposedPorts, JSON.stringify(inspect.Config.ExposedPorts ?? null));
check('image declares no volumes', !inspect.Config.Volumes, JSON.stringify(inspect.Config.Volumes ?? null));
check('image runs as non-root', inspect.Config.User === 'node', inspect.Config.User);

const p = spawn('docker', RUN, { stdio: ['pipe', 'pipe', 'pipe'] });
let out = '';
let err = '';
p.stdout.on('data', (d) => (out += d));
p.stderr.on('data', (d) => (err += d));
for (const m of msgs) p.stdin.write(JSON.stringify(m) + '\n');
setTimeout(() => p.stdin.end(), 4000);
p.on('exit', () => {
  const res = out.trim() ? out.trim().split('\n').map((l) => JSON.parse(l)) : [];
  const by = (id) => res.find((r) => r.id === id);
  check('server started sandboxed', err.includes('ready (stdio, sandboxed, egress blocked)'), err.trim().split('\n')[0]);
  check('only the two public tools', JSON.stringify(by(1)?.result?.tools?.map((t) => t.name)) === '["fsa_trace","irs_trace"]');
  check('IRS trace verified', by(2)?.result?.structuredContent?.integrity?.all_evidence_verified === true && by(2)?.result?.structuredContent?.determination?.outcome === 'replace_rejected_submissions');
  check('FSA loan limit exception verified', by(5)?.result?.structuredContent?.integrity?.all_evidence_verified === true && by(5)?.result?.structuredContent?.determination?.outcome === 'exception_applies');
  check('FSA trace verified', by(3)?.result?.structuredContent?.integrity?.all_evidence_verified === true && by(3)?.result?.structuredContent?.determination?.outcome === 'response_in_5.0e_all_years');
  check('path and extra field rejected', by(4)?.result?.isError === true);
  check('canary not echoed', !(out + err).includes(canary));
  // Network: confirm the container has no interface other than loopback.
  let ifaces = '';
  try {
    ifaces = execFileSync('docker', ['run', '--rm', '--network', 'none', '--entrypoint', 'node', image, '-e', 'console.log(Object.keys(require("os").networkInterfaces()).join(","))'], { encoding: 'utf8' }).trim();
  } catch (e) { ifaces = 'error'; }
  check('container has loopback only', ifaces === 'lo', ifaces);
  const ok = checks.every((c) => c.ok);
  console.log(JSON.stringify({ image, image_id: inspect.Id, docker_args: RUN.slice(0, -1), verified: ok, checks }, null, 2));
  process.exit(ok ? 0 : 1);
});
