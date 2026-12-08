// Regressions: citation scope, section attribution, cited screens and third-party identifiers.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPacket } from '../dist/resolver.js';
import { IrsTraceInput, FsaTraceInput, TOOL_DEFS } from '../dist/catalog.js';
import { ROOT } from './helpers.js';

const IRS = 'irs.iris-a2a-correction-vs-replacement';
const irs = (a: Record<string, unknown> = {}) => buildPacket('irs_trace', IrsTraceInput.parse({ topic: IRS, ...a })) as any;
const fsa = (a: Record<string, unknown> = {}) => buildPacket('fsa_trace', FsaTraceInput.parse({ topic: 'fsa.cod-50e-rollout', ...a })) as any;
const quoteIn = (p: any, id: string, re: RegExp) => p.findings.find((f: any) => f.id === id).evidence.find((e: any) => re.test(e.quote));

describe('the short answer states the general threshold and its exceptions', () => {
  it('names the 10-return threshold as general, the >100-partner rule, and both medium rules', () => {
    const s = irs().short_answer;
    expect(s).toMatch(/As a general threshold/);
    expect(s).toMatch(/partnership with more than 100 partners must file electronically/);
    expect(s).toMatch(/If an original had to be filed electronically, its correction is filed electronically/);
    expect(s).toMatch(/if an original was permitted on paper and filed on paper, its correction is filed on paper/);
    expect(s).not.toMatch(/A correction follows the medium of its original/);
  });
});

describe('section attribution is pinned and asserted', () => {
  const p = irs();
  it.each([
    ['COR-3', /^3\. Include an IRSubmissionGrp/, /^Sec\. 6\.1\.1, PDF page 55/],
    ['ACK-1', /^Accepted with Errors/, /^Sec\. 5, PDF page 53/],
    ['EXT-1', /^Cannot be corrected or replaced/, /^Sec\. 7, PDF page 62/],
  ])('%s quote %s is in the right section', (id, q, pin) => {
    expect(quoteIn(p, id as string, q as RegExp).pinpoint).toMatch(pin as RegExp);
  });

  it('every IRS Pub 5718 pinpoint names a section that is a real heading', () => {
    const anchors = JSON.parse(readFileSync(join(ROOT, 'sources/manifest.json'), 'utf8')).sources.find((s: any) => s.id === 'irs.p5718').anchors.map((a: any) => a.label);
    for (const f of p.findings) for (const e of f.evidence.filter((x: any) => x.source_id === 'irs.p5718')) expect(anchors, `${f.id} ${e.pinpoint}`).toContain(e.pinpoint.split(', PDF page')[0]);
  });

  it('eCFR spans are paragraph-located extracted text, and the contract scopes raw XML lines to the XSDs', () => {
    for (const f of p.findings) for (const e of f.evidence.filter((x: any) => x.source_id === 'ecfr.26cfr301.6011-2')) {
      expect(e.pinpoint).toMatch(/^26 CFR 301\.6011-2\(/);
      expect(e.locator.source_text).toBe('extracted_normalized_text');
      expect(e.locator.element_path).toBeUndefined();
    }
    expect(readFileSync(join(ROOT, 'docs/CONNECTION-CONTRACT.md'), 'utf8')).toMatch(/eCFR regulation text is served as extracted text/);
  });
});

describe('the Web Activity Y-to-N instruction cites the screen it names', () => {
  it('attaches the School Options Information quote', () => {
    const line = fsa({ document_kind: 'web_activity_response' }).determination.detail_evidence.find((d: any) => /School Options Information/.test(d.detail));
    expect(line.spans.map((s: any) => s.quote).join(' ')).toContain('"School Options Information" screen');
    expect(line.spans.every((s: any) => s.verified)).toBe(true);
  });
});

describe('third-party scope and the PrevSubmittedRecRecipientGrp span', () => {
  it('cites the group requirement on the intake identifier line', () => {
    const p = irs({ ack_status: 'Accepted', original_intake: 'FIRE', record_issue: 'incorrect_amounts', prior_correction_accepted: false });
    const line = p.determination.detail_evidence.find((d: any) => /OtherIntakeSystemNm "FIRE"/.test(d.detail));
    expect(line.spans.map((s: any) => s.quote).join(' ')).toContain("must complete the 'PrevSubmittedRecRecipientGrp' element");
    expect(p.determination.detail_evidence.find((d: any) => /original FIRE submission/.test(d.detail)).label).toBe('Verified');
  });

  it('applies the FIRE matching rule to third-party records only as an inference', () => {
    const p = irs({ ack_status: 'Accepted', original_intake: 'Third Party', record_issue: 'incorrect_amounts', prior_correction_accepted: false });
    const line = p.determination.detail_evidence.find((d: any) => /third-party submission/.test(d.detail));
    expect(line.label).toBe('Inferred');
    expect(p.determination.basis).toBe('inferred');
  });

  it('scopes Third Party to records without an available UniqueRecordId, in the schema, question, claim and U-7', () => {
    const desc = (TOOL_DEFS[1].inputSchema.properties as any).original_intake.description;
    expect(desc).toMatch(/whose UniqueRecordId is not available/);
    expect(irs({ ack_status: 'Accepted', record_issue: 'incorrect_amounts' }).questions_to_ask[0]).toMatch(/third party whose UniqueRecordId is not available/);
    const p = irs();
    expect(p.findings.find((f: any) => f.id === 'COR-4').claim).toMatch(/third-party filing alone does not establish that/);
    expect(p.unknowns.find((u: any) => u.id === 'U-7').text).toMatch(/UniqueRecordId was not available/);
  });

  it('U-5 describes Sec. 6.3.2 and Sec. 6.4.1-6.4.2 starting points correctly', () => {
    const u5 = irs().unknowns.find((u: any) => u.id === 'U-5').text;
    expect(u5).toMatch(/Sec\. 6\.3\.2 starts from a fully rejected original/);
    expect(u5).toMatch(/Sec\. 6\.4\.1-6\.4\.2 start from a Partially Accepted original/);
  });
});
