// Regression: IRIS mandate scope, the 10-return threshold, corrections,
// exceptions, waivers and the exact penalty clause.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPacket } from '../dist/resolver.js';
import { ROOT } from './helpers.js';

const p = buildPacket('irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement' } as never) as any;
const f = (id: string) => p.findings.find((x: any) => x.id === id);
const pins = (id: string) => f(id).evidence.map((e: any) => e.pinpoint);

describe('regression: IRIS mandate scope', () => {
  it('SCOPE-1 is scoped to the forms IRIS supports and cites the Sec. 1 form list with 1098-T', () => {
    expect(f('SCOPE-1').claim).toMatch(/information returns it supports/);
    expect(f('SCOPE-1').applicability).toMatch(/Not the Form W-2 series/);
    const listed = f('SCOPE-1').evidence.find((e: any) => e.quote.includes('Form 1098-T, Tuition Statement'));
    expect(listed.pinpoint).toMatch(/^Sec\. 1, PDF page 6/);
    expect(pins('SCOPE-1').join(' ')).toMatch(/26 CFR 301\.6011-2\(b\)\(2\)/);
  });

  it('the 1098-T legal quote is the full (b)(1) clause, not a bare form name', () => {
    const q = f('LEG-1').evidence[0];
    expect(q.quote).toMatch(/Form 1098-T, .* must be submitted electronically, except as otherwise provided in paragraph \(c\)/);
    expect(q.pinpoint).toBe('26 CFR 301.6011-2(b)(1)');
    for (const e of p.findings.flatMap((x: any) => x.evidence)) expect(e.quote.trim()).not.toBe('Form 1098-T');
  });

  it('the threshold aggregates covered returns and excludes corrections, with the partnership rule', () => {
    expect(f('LEG-2').claim).toMatch(/aggregates/);
    expect(f('LEG-2').claim).toMatch(/excludes corrected returns/);
    expect(pins('LEG-2')).toEqual(['26 CFR 301.6011-2(c)(1)', '26 CFR 301.6011-2(c)(4)(i)', '26 CFR 301.6011-2(c)(3)']);
  });

  it('keeps the paper-original correction rule', () => {
    expect(pins('LEG-3')).toEqual(['26 CFR 301.6011-2(c)(4)(ii)(A)', '26 CFR 301.6011-2(c)(4)(ii)(B)']);
    expect(p.ripple.map((e: any) => e.from)).toContain('Paper original');
  });

  it('keeps waivers and exemptions, with Pub 5718 Sec. 8', () => {
    expect(pins('LEG-4').slice(0, 2)).toEqual(['26 CFR 301.6011-2(c)(6)(i)', '26 CFR 301.6011-2(c)(6)(ii)']);
    expect(pins('LEG-4').slice(2).every((x: string) => x.startsWith('Sec. 8, PDF page 64'))).toBe(true);
  });

  it('cites the exact penalty clause and no unsupported "related sections"', () => {
    expect(pins('LEG-5').slice(0, 2)).toEqual(['26 CFR 301.6011-2(f)', '26 CFR 301.6011-2(f)']);
    expect(f('LEG-5').evidence[1].quote).toContain('See sections 6652, 6693, and 6721');
    const yaml = readFileSync(join(ROOT, 'crosswalk/irs/iris-a2a-correction-replacement.yaml'), 'utf8');
    expect(yaml).not.toMatch(/related sections/);
    expect(p.layers.legal_authority).toEqual(['LEG-1', 'LEG-2', 'LEG-3', 'LEG-4', 'LEG-5']);
  });
});
