// Regressions: zero amounts on resent corrections and release paths with spaces.
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPacket } from '../dist/resolver.js';
import { IrsTraceInput } from '../dist/catalog.js';
import { ROOT } from './helpers.js';

const T = 'irs.iris-a2a-correction-vs-replacement';
const run = (a: Record<string, unknown>) => buildPacket('irs_trace', IrsTraceInput.parse({ topic: T, ...a })) as any;
const find = (p: any, id: string) => p.findings.find((f: any) => f.id === id);
const REJ_C = { ack_status: 'Rejected', transmission_type: 'C', rejection_stage: 'business_rule', rejected_content: 'information_returns_only' };
const PA_C = { ack_status: 'Partially Accepted', transmission_type: 'C' };

describe('a resent correction of a return that should not have been filed keeps the zero amounts', () => {
  for (const [name, base, lead] of [['Rejected', REJ_C, 'REP-1'], ['Partially Accepted', PA_C, 'REP-6']] as const) {
    it(`${name} C: 1-step with 0 for all amounts, COR-5 applies and is cited, type stays C`, () => {
      const p = run({ ...base, record_issue: 'should_not_have_been_filed' });
      expect(p.determination.outcome).toBe('resend_as_correction');
      expect(p.determination.findings).toEqual([lead, 'COR-2', 'COR-5']);
      expect(find(p, 'COR-5').applicability_status).toBe('applies');
      const details = p.determination.details.join(' ');
      expect(details).toMatch(/0 for all amounts/);
      expect(details).toMatch(/TransmissionTypeCd C/);
      expect(details).not.toMatch(/2-step/);
      expect(p.integrity.all_evidence_verified).toBe(true);
    });
    it(`${name} C, record issue unknown: the zero-amount case is named, COR-5 is conditional background`, () => {
      const p = run(base);
      expect(p.determination.background).toEqual(['COR-3', 'COR-5']);
      expect(find(p, 'COR-5')).toMatchObject({ applicability_status: 'conditional', conditional_on: ['record_issue'] });
      expect(p.determination.details.join(' ')).toMatch(/0 for all amounts if the return should not have been filed/);
    });
    it(`${name} C, other 1-step issues: no zero-amount instruction`, () => {
      for (const record_issue of ['incorrect_amounts', 'incorrect_name_or_tin', 'incorrect_code_or_indicator']) {
        const p = run({ ...base, record_issue });
        expect(p.determination.findings, record_issue).not.toContain('COR-5');
        expect(p.determination.details.join(' '), record_issue).not.toMatch(/0 for all amounts/);
      }
    });
  }
});

describe('verify-release installs the tarball when the assets path contains spaces', () => {
  it('both layouts pass from a folder named with spaces', () => {
    const base = mkdtempSync(join(tmpdir(), 'hecm spaces '));
    const assets = join(base, 'release assets v0');
    mkdirSync(assets);
    try {
      const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const staging = mkdtempSync(join(tmpdir(), 'hecmpack-'));
      try {
        execFileSync(npm, ['pack', '--ignore-scripts', '--pack-destination', staging], { cwd: ROOT, shell: process.platform === 'win32', stdio: 'ignore' });
        const tgz = readdirSync(staging).find((f) => f.endsWith('.tgz'))!;
        const body = readFileSync(join(staging, tgz));
        writeFileSync(join(assets, tgz), body);
        writeFileSync(join(assets, 'SHA256SUMS.txt'), `${createHash('sha256').update(body).digest('hex')}  ${tgz}\n`);
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
      const r = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-release.mjs'), '--assets', assets], { encoding: 'utf8', timeout: 300000 });
      // On failure, show why the verifier printed nothing.
      expect(r.stdout, `status=${r.status} signal=${r.signal} error=${r.error?.message ?? ""} stderr=${r.stderr.slice(0, 1000)}`).not.toBe("");
      const out = JSON.parse(r.stdout);
      const ok = (name: string) => out.checks.find((c: any) => c.name === name);
      // Tag and receipt checks depend on the checkout, not on the path; only the install path is under test here.
      expect(ok('tarball copy for the dependency install has the verified hash')?.ok).toBe(true);
      expect(ok('tarball installs as an npm dependency offline')).toMatchObject({ ok: true });
      expect(out.artifact_smoke.verified).toBe(true);
      expect(out.artifact_smoke_dependency.verified).toBe(true);
      // Going-public review: the report is a release asset, so it names no local path.
      expect(ok('report names no local path')).toMatchObject({ ok: true });
      for (const p of [homedir(), tmpdir(), base, ROOT]) {
        for (const form of [p, p.split('\\').join('/'), JSON.stringify(p).slice(1, -1)]) expect(r.stdout).not.toContain(form);
      }
      writeFileSync(join(assets, 'verify-release.json'), r.stdout);
      // The gate reads the text assets; the tarball is checked by unpacking it and scanning its contents,
      // because compressed bytes can match a rule by chance.
      const gate = spawnSync(process.execPath, [join(ROOT, 'scripts/privacy-gate.mjs'), assets], { encoding: 'utf8' });
      expect(gate.stderr).toBe('');
      expect(gate.status).toBe(0);
      const unpacked = join(base, 'unpacked');
      mkdirSync(unpacked);
      const winTar = process.env.SystemRoot ? join(process.env.SystemRoot, 'System32', 'tar.exe') : '';
      const tarBin = process.platform === 'win32' && existsSync(winTar) ? winTar : 'tar';
      execFileSync(tarBin, ['-xzf', join(assets, readdirSync(assets).find((f) => f.endsWith('.tgz'))!), '-C', unpacked]);
      const inner = spawnSync(process.execPath, [join(ROOT, 'scripts/privacy-gate.mjs'), join(unpacked, 'package')], { encoding: 'utf8' });
      expect(inner.stderr).toBe('');
      expect(inner.status).toBe(0);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }, 360000);
});
