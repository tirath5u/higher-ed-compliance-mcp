// Regression: each 5.0e constraint and parent is pinned to its full declaration,
// the 5.0d comparison is demonstrated, importer guidance is inference, loan-type
// applicability is pending, and LEG-1 is general attribution only.
import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { loadSources } from '../dist/sources.js';
import { FsaTraceInput } from '../dist/catalog.js';

const run = (a: Record<string, unknown> = {}) => buildPacket('fsa_trace', FsaTraceInput.parse({ topic: 'fsa.cod-50e-rollout', ...a })) as any;
const p = run();
const f = (id: string) => p.findings.find((x: any) => x.id === id);
const TAGS = ['ReducedAnnualLimit', 'PreviouslyClassifiedCIP', 'CreditHours', 'FullTimeCreditHours', 'ArticulationAgreement', 'TimeToCredentialMet', 'DualDegreeProgram', 'DualEnrollmentCIP'];

describe('regression: complete 5.0e claim-to-quote mapping', () => {
  it('each new element is quoted as its full declaration under the stated parent type', () => {
    const parent: Record<string, string> = { ReducedAnnualLimit: 'LoanAwardType', PreviouslyClassifiedCIP: 'CIPType' };
    for (const tag of TAGS) {
      const e = f('XSD-2').evidence.find((x: any) => x.quote.includes(`name="${tag}"`));
      expect(e, tag).toBeDefined();
      expect(e.verified).toBe(true);
      expect(e.quote.endsWith('</xsd:element>') || e.quote.endsWith('/>'), tag).toBe(true);
      expect(e.locator.element_path, tag).toContain(`xsd:complexType[@name='${parent[tag] ?? 'DLDisbursementType'}']`);
      expect(e.locator.element_path.endsWith(`xsd:element[@name='${tag}']`)).toBe(true);
    }
  });

  it('every type parent named in XSD-3 is pinned to its declaration', () => {
    const quotes = f('XSD-3').evidence.map((e: any) => e.quote).join('\n');
    for (const t of ['PLUSAwardType', 'StaffordAwardType', 'SubsidizedAwardType', 'UnsubsidizedAwardType', 'DLDisbursementType', 'GrantDisbursementType']) expect(quotes).toContain(`complexType name="${t}"`);
    const dl = f('XSD-3').evidence.filter((e: any) => e.quote.includes('type="cod:DLDisbursementType"')).map((e: any) => e.locator.element_path);
    expect(dl.join(' ')).toMatch(/PLUSAwardType/);
    expect(dl.join(' ')).toMatch(/SubsidizedAwardType/);
    expect(dl.join(' ')).toMatch(/UnsubsidizedAwardType/);
  });

  it('demonstrates the 5.0d comparison: no new name exists in 5.0d, and the 5.0d neighbours are quoted', () => {
    const d = loadSources().get('fsa.cod-xsd-50d')!.raw!;
    for (const tag of TAGS) expect(d.includes(`"${tag}"`), tag).toBe(false);
    expect(f('XSD-4').evidence.every((e: any) => e.source_id === 'fsa.cod-xsd-50d' && e.verified)).toBe(true);
  });

  it('importer guidance is a separate, labeled inference', () => {
    expect(f('IMP-1').label).toBe('Inferred');
    expect(f('XSD-1').claim).not.toMatch(/importer/i);
    expect(f('ROLL-4').applicability).toMatch(/inference \(IMP-1\)/);
    const u = run({ award_year: 'prior', document_kind: 'unsolicited_response' });
    const line = u.determination.detail_evidence.find((d: any) => /importer/i.test(d.detail));
    expect(line.label).toBe('Inferred');
    expect(u.determination.basis).toBe('inferred');
  });

  it('exact loan-type applicability is pending, with no subsidized/unsubsidized boundary', () => {
    const c = p.conflicts.find((x: any) => x.id === 'SCOPE-1');
    expect(c.resolution).toMatch(/Pending ED \(U-5\)/);
    expect(c.resolution).not.toMatch(/outside Direct Loan subsidized and unsubsidized/);
    expect(p.unknowns.find((u: any) => u.id === 'U-5').status).toBe('pending_publication');
  });

  it('LEG-1 is general attribution only', () => {
    expect(f('LEG-1').label).toBe('Secondary');
    expect(f('LEG-1').claim).toMatch(/^General attribution only/);
    expect(p.authority_chain.find((l: any) => l.level === 'statute').status).toBe('source_unavailable');
  });

  it('Web Activity Y-to-N and full schema validation have direct evidence', () => {
    expect(f('ROLL-6').evidence.some((e: any) => e.quote.includes('from "Y" to "N."'))).toBe(true);
    expect(f('ROLL-10').evidence.some((e: any) => e.quote.includes('fully validate all Common Record batches'))).toBe(true);
    expect(f('ROLL-10').evidence.find((e: any) => e.quote.includes('fully validate')).pinpoint).toBe('section "Full COD Schema Validation"');
  });

  it('every FSA determination line carries a verified span', () => {
    for (const a of [
      { award_year: '2027-28', document_kind: 'outbound_document' },
      { award_year: '2026-27', document_kind: 'outbound_document' },
      { award_year: '2027-28', document_kind: 'solicited_response' },
      { award_year: 'prior', document_kind: 'solicited_response' },
      { document_kind: 'unsolicited_response' },
      { document_kind: 'web_activity_response' },
      { document_kind: 'school_report' },
    ]) {
      const d = run(a).determination;
      expect(d.detail_evidence.length).toBe(d.details.length);
      for (const l of d.detail_evidence) for (const s of l.spans) expect(s.verified, l.detail).toBe(true);
    }
  });
});
