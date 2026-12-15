#!/usr/bin/env node
// Turns a Vitest JSON report into a dated test receipt and records "tested"
// in status/capabilities.json only when every test in the run passed.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const report = JSON.parse(readFileSync(join(root, 'receipts/vitest.json'), 'utf8'));
const git = (...a) => { try { return execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim(); } catch { return null; } };
const sha = (p) => createHash('sha256').update(readFileSync(join(root, p))).digest('hex');

const files = report.testResults.map((f) => ({
  file: basename(f.name),
  status: f.status,
  tests: f.assertionResults.map((t) => ({ name: t.fullName, status: t.status })),
}));
const passed = report.success === true && report.numFailedTests === 0 && report.numPendingTests === 0;
const date = new Date().toISOString().slice(0, 10);
const receipt = {
  receipt_version: 2,
  package: pkg.name,
  version: pkg.version,
  commit: git('rev-parse', 'HEAD'),
  working_tree_clean: git('status', '--porcelain', '--untracked-files=no') === '',
  date,
  node: process.version,
  platform: `${os.platform()} ${os.release()} ${os.arch()}`,
  platform_key: os.platform(),
  totals: { tests: report.numTotalTests, passed: report.numPassedTests, failed: report.numFailedTests, skipped: report.numPendingTests },
  passed,
  source_manifest_sha256: sha('sources/manifest.json'),
  crosswalk_sha256: { fsa: sha('crosswalk/fsa/cod-50e-rollout.yaml'), fsa_lle: sha('crosswalk/fsa/loan-limit-exception.yaml'), irs: sha('crosswalk/irs/iris-a2a-correction-replacement.yaml') },
  files,
};
mkdirSync(join(root, 'receipts'), { recursive: true });
const name = `receipts/test-receipt-v${pkg.version}-${os.platform()}.json`;
const body = JSON.stringify(receipt, null, 2) + '\n';
writeFileSync(join(root, name), body);
const receiptSha = createHash('sha256').update(body).digest('hex');

// Capability -> test files that must all pass for "tested".
const REQUIRED = {
  'fsa_trace:fsa.cod-50e-rollout': ['fsa-trace.test.ts', 'evidence.test.ts', 'isolation.test.ts', 'privacy-gate.test.ts', 'readiness.test.ts', 'packaging.test.ts', 'locator.test.ts', 'fsa-50e-mapping.test.ts', 'citations-review.test.ts', 'release-docs-review.test.ts', 'resend-review.test.ts', 'public-ready.test.ts', 'egress-guard.test.ts', 'http.test.ts', 'web.test.ts', 'docs.test.ts'],
  'fsa_trace:fsa.loan-limit-exception': ['fsa-lle.test.ts', 'evidence.test.ts', 'isolation.test.ts', 'privacy-gate.test.ts', 'readiness.test.ts', 'packaging.test.ts', 'locator.test.ts', 'citations-review.test.ts', 'release-docs-review.test.ts', 'public-ready.test.ts', 'egress-guard.test.ts', 'http.test.ts', 'web.test.ts', 'docs.test.ts'],
  'irs_trace:irs.iris-a2a-correction-vs-replacement': ['irs-trace.test.ts', 'evidence.test.ts', 'isolation.test.ts', 'privacy-gate.test.ts', 'readiness.test.ts', 'packaging.test.ts', 'locator.test.ts', 'conditional.test.ts', 'iris-evidence.test.ts', 'iris-mandate.test.ts', 'citations-review.test.ts', 'applicability-review.test.ts', 'release-docs-review.test.ts', 'resend-review.test.ts', 'public-ready.test.ts', 'egress-guard.test.ts', 'http.test.ts', 'web.test.ts', 'docs.test.ts'],
};
// Other platforms' receipts for the same commit (for example the Linux CI receipt,
// downloaded into receipts/ before the tag commit) are listed per platform.
const platformReceipts = [{ platform: os.platform(), receipt: `${name}#sha256:${receiptSha}` }];
for (const f of readdirSync(join(root, 'receipts')).filter((n) => n.startsWith(`test-receipt-v${pkg.version}-`) && n.endsWith('.json')).sort()) {
  const rel = `receipts/${f}`;
  if (rel === name) continue;
  const raw = readFileSync(join(root, rel));
  const r = JSON.parse(raw.toString('utf8'));
  if (r.commit === receipt.commit && r.passed === true && r.working_tree_clean === true && r.version === pkg.version && r.platform_key) {
    platformReceipts.push({ platform: r.platform_key, receipt: `${rel}#sha256:${createHash('sha256').update(raw).digest('hex')}` });
  }
}
const caps = JSON.parse(readFileSync(join(root, 'status/capabilities.json'), 'utf8'));
for (const c of caps.capabilities) {
  const need = REQUIRED[c.id] ?? [];
  const ok = passed && need.length > 0 && need.every((f) => files.find((x) => x.file === f)?.status === 'passed');
  if (ok && receipt.working_tree_clean) {
    c.tested = date;
    c.tested_commit = receipt.commit;
    c.tested_version = pkg.version;
    c.receipt = `${name}#sha256:${receiptSha}`;
    c.platform_receipts = platformReceipts;
    if (pkg.version.includes('-')) {
      c.candidate = `v${pkg.version}`;
      c.release_state = 'candidate pending independent review';
    } else {
      c.candidate = null;
      c.release_state = 'released';
      c.released = `v${pkg.version} (${date})`;
    }
  }
}
writeFileSync(join(root, 'status/capabilities.json'), JSON.stringify(caps, null, 2) + '\n');
console.log(`${name}: ${passed ? 'PASSED' : 'FAILED'} ${receipt.totals.passed}/${receipt.totals.tests}, commit ${receipt.commit}, clean tree ${receipt.working_tree_clean}`);
if (!passed) process.exit(1);
