// Regressions: install docs, crosswalk inputs, contract fields, rejected corrections and release evidence.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPacket } from '../dist/resolver.js';
import { loadTopics } from '../dist/crosswalk.js';
import { IrsTraceInput, FsaTraceInput, FSA_TOPIC_INPUTS } from '../dist/catalog.js';
import { ROOT } from './helpers.js';

const T = 'irs.iris-a2a-correction-vs-replacement';
const run = (a: Record<string, unknown>) => buildPacket('irs_trace', IrsTraceInput.parse({ topic: T, ...a })) as any;
const find = (p: any, id: string) => p.findings.find((f: any) => f.id === id);
const doc = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const DEPRECATED = ['wrong_form_type', 'form_8809_only'];
const REJ_C = { ack_status: 'Rejected', transmission_type: 'C', rejection_stage: 'business_rule', rejected_content: 'information_returns_only' };

describe('install and README claims match what ships', () => {
  it('no stale test count, and npm test is scoped to a source checkout', () => {
    expect(doc('README.md')).not.toMatch(/npm test\s+#\s*\d+ tests/);
    expect(doc('docs/INSTALL.md')).toMatch(/in a source checkout, `npm test` reports every test passed \(the tarball ships no tests\)/);
  });
  it('the claim that verify-release runs both layouts on the release tarball is backed by the script', () => {
    const v = doc('scripts/verify-release.mjs');
    expect(v).toMatch(/'--unpacked', pkgDir/);
    expect(v).toMatch(/'--dependency', consumer/);
    expect(v).toMatch(/'--offline'/);
    // npm runs in the consumer folder through the Windows shell: install a copy by file name.
    expect(v).toContain('copyFileSync(resolve(dir, tgz), join(consumer, tgz))');
    expect(v).toContain("['install', `./${tgz}`,");
    expect(v).toMatch(/artifact_smoke_dependency/);
    expect(doc('docs/INSTALL.md')).toMatch(/runs both against the release tarball itself/);
  });
});

describe('every crosswalk scope.inputs lists every non-deprecated input', () => {
  it('IRS and FSA', () => {
    const irsKeys = Object.keys((IrsTraceInput as any).shape).filter((k) => k !== 'topic' && !DEPRECATED.includes(k)).sort();
    expect(Object.keys((loadTopics().get(T) as any).scope.inputs).sort(), T).toEqual(irsKeys);
    // Each FSA topic lists exactly its own inputs, and together they cover the whole schema.
    const all = new Set<string>();
    for (const [topic, keys] of Object.entries(FSA_TOPIC_INPUTS)) {
      expect(Object.keys((loadTopics().get(topic) as any).scope.inputs).sort(), topic).toEqual([...keys].sort());
      keys.forEach((k) => all.add(k));
    }
    expect([...all].sort()).toEqual(Object.keys((FsaTraceInput as any).shape).filter((k) => k !== 'topic').sort());
  });
});

describe('every readiness field is documented in the connection contract', () => {
  it('each key the packet emits appears in the readiness row', () => {
    const row = doc('docs/CONNECTION-CONTRACT.md').split('\n').find((l) => l.startsWith('| `readiness` |'))!;
    const documented = row.split('|')[2]!;
    for (const k of Object.keys(run({}).readiness)) expect(documented, k).toMatch(new RegExp(`\\b${k}\\b`));
  });
});

describe('a Rejected correction is resent under the procedure it was filed under', () => {
  it('incorrect amounts: 1-step only, no 2-step anywhere', () => {
    const p = run({ ...REJ_C, record_issue: 'incorrect_amounts' });
    expect(p.determination.findings).toEqual(['REP-1', 'COR-2']);
    expect(find(p, 'COR-3')).toBeUndefined();
    expect(p.determination.details.join(' ')).toMatch(/Follow the 1-step correction procedures/);
    expect(p.determination.details.join(' ') + p.short_answer).not.toMatch(/2-step/);
  });
  it('wrong form type: Step 1 of the 2-step, COR-3 applies and is cited', () => {
    const p = run({ ...REJ_C, record_issue: 'wrong_form_type' });
    expect(p.determination.findings).toEqual(['REP-1', 'COR-2', 'COR-3']);
    expect(find(p, 'COR-3').applicability_status).toBe('applies');
    expect(p.determination.details.join(' ')).toMatch(/Step 1 of the 2-step correction/);
    expect(p.determination.details.join(' ')).not.toMatch(/Follow the 1-step correction procedures/);
  });
  it('record issue unknown: no blanket 1-step rule; COR-3 is conditional background', () => {
    const p = run(REJ_C);
    expect(p.determination.findings).toEqual(['REP-1', 'COR-2']);
    expect(p.determination.background).toEqual(['COR-3', 'COR-5']);
    expect(find(p, 'COR-3')).toMatchObject({ applicability_status: 'conditional', conditional_on: ['record_issue'] });
    expect(p.determination.details.join(' ')).not.toMatch(/^Follow the 1-step correction procedures/m);
    expect(p.determination.details.join(' ')).toMatch(/only if the record was filed on the wrong form type/);
    expect(p.short_answer).not.toMatch(/2-step/);
  });
  it('record issue none asks', () => {
    expect(run({ ...REJ_C, record_issue: 'none' }).determination).toBeNull();
  });
});

describe('CI smoke reports are not presented as evidence for the release tarball', () => {
  it('the docs say which tarball each report covers', () => {
    expect(doc('docs/INSTALL.md')).toMatch(/CI smoke reports are not release assets/);
    expect(doc('docs/REVIEW-GUIDE.md')).toMatch(/CI smoke reports are not attached to the release/);
  });
});
