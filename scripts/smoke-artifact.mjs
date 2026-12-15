#!/usr/bin/env node
// Real MCP smoke test of an installed artifact: handshake, tools/list and both
// tool calls, through the shipped launcher, with synthetic inputs only.
//
// Usage:
//   node scripts/smoke-artifact.mjs --unpacked <package dir>
//       the release tarball extracted as is (no npm install)
//   node scripts/smoke-artifact.mjs --dependency <project dir>
//       a project where `npm install <tgz>` added the package as a dependency;
//       runs the installed bin shim, not a copy of the launcher
// Prints a JSON result and exits 0 only when every check passes.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const NAME = 'higher-ed-compliance-mcp';
const [mode, dirArg] = process.argv.slice(2);
if (!['--unpacked', '--dependency'].includes(mode) || !dirArg) {
  console.error('usage: smoke-artifact.mjs --unpacked <package dir> | --dependency <project dir>');
  process.exit(2);
}
const dir = resolve(dirArg);
const pkgDir = mode === '--unpacked' ? dir : join(dir, 'node_modules', NAME);
const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail: String(detail) });

const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
check('package name', pkg.name === NAME, pkg.name);
// Bundled dependencies: every runtime dependency resolves inside the package folder.
for (const dep of Object.keys(pkg.dependencies ?? {})) {
  check(`dependency ${dep} is bundled inside the package`, existsSync(join(pkgDir, 'node_modules', ...dep.split('/'), 'package.json')));
}

// Minimal environment, the same names the launcher keeps.
const env = {};
for (const k of ['SystemRoot', 'SYSTEMROOT', 'windir', 'PATH', 'Path', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT']) if (process.env[k] !== undefined) env[k] = process.env[k];

let cmd;
let args;
let shell = false;
if (mode === '--unpacked') {
  cmd = process.execPath;
  args = [join(pkgDir, 'bin', 'launch.mjs')];
} else if (process.platform === 'win32') {
  // npm writes a .cmd shim on Windows; run it the way a client would.
  const shim = join(dir, 'node_modules', '.bin', `${NAME}.cmd`);
  check('bin shim installed', existsSync(shim), shim);
  cmd = `"${shim}"`;
  args = [];
  shell = true;
} else {
  const shim = join(dir, 'node_modules', '.bin', NAME);
  check('bin shim installed', existsSync(shim), shim);
  cmd = shim;
  args = [];
}

const IRS = 'irs.iris-a2a-correction-vs-replacement';
const FSA = 'fsa.cod-50e-rollout';
const msgs = [
  { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke-artifact', version: '0' } } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'irs_trace', arguments: { topic: IRS, ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' } } },
  { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: FSA, award_year: '2026-27', document_kind: 'unsolicited_response' } } },
  { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: 'not-a-topic' } } },
  { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'fsa_trace', arguments: { topic: 'fsa.loan-limit-exception', borrower: 'graduate_or_professional_student', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, left_program: false, time_to_credential_remaining: true } } },
];

const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env, shell, windowsHide: true });
let err = '';
p.stderr.on('data', (d) => (err += d));
const want = new Set([0, 1, 2, 3, 4, 5]);
const responses = new Map();
let buf = '';
p.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try {
      const m = JSON.parse(line);
      if (m.id !== undefined) responses.set(m.id, m);
    } catch {}
    if ([...want].every((id) => responses.has(id))) p.stdin.end();
  }
});
for (const m of msgs) p.stdin.write(JSON.stringify(m) + '\n');
const timer = setTimeout(() => p.stdin.end(), 20000);
p.on('exit', (code) => {
  clearTimeout(timer);
  const by = (id) => responses.get(id);
  const init = by(0)?.result;
  check('server started sandboxed', err.includes('ready (stdio, sandboxed, egress blocked)'), err.trim().split('\n')[0] ?? '');
  check('initialize returns this package and version', init?.serverInfo?.name === NAME && init?.serverInfo?.version === pkg.version, JSON.stringify(init?.serverInfo ?? null));
  check('exactly the two public tools', JSON.stringify(by(1)?.result?.tools?.map((t) => t.name)) === '["fsa_trace","irs_trace"]');
  const irs = by(2)?.result?.structuredContent;
  check('irs_trace answers from verified evidence', irs?.determination?.outcome === 'replace_rejected_submissions' && irs?.integrity?.all_evidence_verified === true, irs?.determination?.outcome);
  const fsa = by(3)?.result?.structuredContent;
  check('fsa_trace answers from verified evidence', fsa?.determination?.outcome === 'response_in_5.0e_all_years' && fsa?.integrity?.all_evidence_verified === true, fsa?.determination?.outcome);
  check('unknown topic rejected', by(4)?.result?.isError === true);
  const lle = by(5)?.result?.structuredContent;
  check('fsa_trace loan limit exception answers from verified evidence', lle?.determination?.outcome === 'exception_applies' && lle?.integrity?.all_evidence_verified === true, lle?.determination?.outcome);
  // Before a release receipt exists the new capability makes no readiness claim (receipt null); once it has one, it must be the receipt the other capabilities cite. verify-release enforces one shared receipt on the tag.
  check('loan limit exception readiness is its own capability, with no receipt or the shared one', lle?.readiness?.id === 'fsa_trace:fsa.loan-limit-exception' && (lle?.readiness?.receipt == null || lle.readiness.receipt === irs?.readiness?.receipt), lle?.readiness?.receipt ?? null);
  const ok = checks.every((c) => c.ok);
  console.log(JSON.stringify({ layout: mode.slice(2), version: pkg.version, verified: ok, exit_code: code, readiness: irs?.readiness ?? null, readiness_lle: lle?.readiness ?? null, checks }, null, 2));
  process.exit(ok ? 0 : 1);
});
