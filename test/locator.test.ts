// Regression: quotes are marked typography-normalized and resolve to one exact
// occurrence, with element path and line range for XML. Repeated text must name its occurrence.
import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { loadSources, locateQuote, elementPath } from '../dist/sources.js';
import { normalize, normalizeWithMap } from '../dist/normalize.js';

const fsa = buildPacket('fsa_trace', { topic: 'fsa.cod-50e-rollout' } as never) as any;
const irs = buildPacket('irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement' } as never) as any;
const ev = (p: any, id: string, re: RegExp) => p.findings.find((f: any) => f.id === id).evidence.find((e: any) => re.test(e.quote));
const FACET = '<xsd:maxInclusive value="99.99"/> <xsd:totalDigits value="4"/> <xsd:fractionDigits value="2"/>';

describe('regression: exact locator identity', () => {
  it('every quote says it is typography-normalized and carries an exact occurrence', () => {
    for (const p of [fsa, irs])
      for (const f of p.findings)
        for (const e of f.evidence) {
          expect(e.quote_form).toBe('typography_normalized');
          expect(e.locator.occurrence, `${f.id}`).toBeGreaterThanOrEqual(1);
          expect(e.locator.occurrence).toBeLessThanOrEqual(e.locator.occurrences);
          expect(normalize(e.locator.excerpt)).toBe(normalize(e.quote));
        }
  });

  it('repeated facet text without an occurrence is ambiguous, not silently the first match', () => {
    const src = loadSources().get('fsa.cod-xsd-50e')!;
    const r = locateQuote(src, FACET);
    expect(r.found).toBe(false);
    expect(r.reason).toMatch(/ambiguous: 2 occurrences/);
    const first = locateQuote(src, FACET, undefined, 1);
    const second = locateQuote(src, FACET, undefined, 2);
    expect(first.element_path).toMatch(/xsd:element\[@name='CreditHours'\]/);
    expect(second.element_path).toMatch(/xsd:element\[@name='FullTimeCreditHours'\]/);
    expect(second.line).toBeGreaterThan(first.line!);
    expect(locateQuote(src, FACET, undefined, 3).found).toBe(false);
  });

  it('pins FullTimeCreditHours and CreditHours separately, with their own bounds and parent', () => {
    const ch = ev(fsa, 'XSD-2', /name="CreditHours"/);
    const ft = ev(fsa, 'XSD-2', /name="FullTimeCreditHours"/);
    expect(ch.pinpoint).toBe('lines 876-885');
    expect(ft.pinpoint).toBe('lines 886-895');
    for (const e of [ch, ft]) {
      expect(e.quote).toContain('<xsd:minInclusive value="0"/>');
      expect(e.quote).toContain('<xsd:maxInclusive value="99.99"/>');
      expect(e.locator.element_path).toMatch(/^xsd:schema\/xsd:complexType\[@name='DLDisbursementType'\]\/xsd:complexContent\/xsd:extension\/xsd:sequence\/xsd:element/);
      expect(e.locator.occurrences).toBe(1);
    }
  });

  it('a multi-line declaration maps back to the exact raw lines, tabs and newlines included', () => {
    const e = ev(fsa, 'XSD-2', /name="ReducedAnnualLimit"/);
    expect(e.locator.source_text).toBe('raw_xml');
    expect(e.locator.line_start).toBe(436);
    expect(e.locator.line_end).toBe(443);
    expect(e.locator.excerpt).toMatch(/\n\t+<xsd:simpleType>/);
    expect(e.locator.element_path).toContain("xsd:complexType[@name='LoanAwardType']");
  });

  it('PDF and HTML quotes point into the extracted, already-normalized text', () => {
    const e = ev(irs, 'REP-3', /duplicate replacement/);
    expect(e.locator.source_text).toBe('extracted_normalized_text');
    expect(e.locator).toMatchObject({ occurrence: 1, occurrences: 3 });
    expect(e.pinpoint).toMatch(/^Sec\. 6\.4, PDF page 60/);
  });

  it('normalizeWithMap matches normalize and maps every character back', () => {
    const raw = 'A\u2019s \t\n\u201cquote\u201d \u2013 \u00a0x\n';
    const { text, map } = normalizeWithMap(raw);
    expect(text).toBe(normalize(raw));
    expect(map.length).toBe(text.length);
    expect(raw[map[text.indexOf('q')]!]).toBe('q');
    const xsd = loadSources().get('fsa.cod-xsd-50e')!;
    expect(xsd.pages[0]).toBe(normalize(xsd.raw!));
  });

  it('elementPath names ancestors by @name', () => {
    const x = '<a name="r"><b><c name="leaf"/></b></a>';
    expect(elementPath(x, x.indexOf('<c'))).toBe("a[@name='r']/b/c[@name='leaf']");
  });
});
