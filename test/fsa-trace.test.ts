import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { FsaTraceInput } from '../dist/catalog.js';

const T = 'fsa.cod-50e-rollout';
const run = (a: Record<string, unknown>) => buildPacket('fsa_trace', FsaTraceInput.parse({ topic: T, ...a }));

describe('fsa_trace: COD schema 5.0e rollout and responses (golden 7 and 8)', () => {
  it('2027-28 documents must use 5.0e', () => {
    expect(run({ award_year: '2027-28', document_kind: 'outbound_document' }).determination?.outcome).toBe('schema_5.0e_required');
  });
  it('2026-27 and prior documents may use 5.0e or older', () => {
    expect(run({ award_year: '2026-27', document_kind: 'outbound_document' }).determination?.outcome).toBe('schema_5.0e_or_older');
    expect(run({ award_year: 'prior', document_kind: 'outbound_document' }).determination?.outcome).toBe('schema_5.0e_or_older');
  });
  it('Solicited prior-year responses echo the incoming version; 2027-28 responses are 5.0e', () => {
    expect(run({ award_year: '2026-27', document_kind: 'solicited_response' }).determination?.outcome).toBe('response_echoes_incoming_version');
    expect(run({ award_year: '2027-28', document_kind: 'solicited_response' }).determination?.outcome).toBe('response_in_5.0e');
  });
  it('Unsolicited and Web Activity responses are 5.0e for all award years', () => {
    expect(run({ award_year: 'prior', document_kind: 'unsolicited_response' }).determination?.outcome).toBe('response_in_5.0e_all_years');
    const web = run({ document_kind: 'web_activity_response' });
    expect(web.determination?.outcome).toBe('response_in_5.0e_all_years');
    expect(web.determination!.findings).toContain('ROLL-6');
  });
  it('School reports stay non-XML', () => {
    expect(run({ document_kind: 'school_report' }).determination?.outcome).toBe('non_xml');
  });
  it('Asks for the award year when it changes the answer', () => {
    const p = run({ document_kind: 'outbound_document' });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask[0]).toMatch(/award year/);
  });
  it('Schema syntax facts cite exact XSD lines for all eight tags', () => {
    const p = run({});
    const xsd2 = p.findings.find((f: any) => f.id === 'XSD-2')!;
    expect(xsd2.status).toBe('supported');
    for (const tag of ['ReducedAnnualLimit', 'PreviouslyClassifiedCIP', 'CreditHours', 'FullTimeCreditHours', 'ArticulationAgreement', 'TimeToCredentialMet', 'DualDegreeProgram', 'DualEnrollmentCIP']) {
      expect(xsd2.evidence.some((e: any) => e.quote.includes(`name="${tag}"`))).toBe(true);
    }
    expect(xsd2.evidence[0].pinpoint).toBe('lines 436-443');
    expect(p.layers.schema_syntax).toEqual(expect.arrayContaining(['XSD-1', 'XSD-2', 'XSD-3']));
  });
  it('Business rules stay pending and outside any readiness claim', () => {
    const p = run({});
    const roll11 = p.findings.find((f: any) => f.id === 'ROLL-11')!;
    expect(roll11.status).toBe('pending_publication');
    expect(roll11.label).toBe('Pending ED');
    expect(p.unknowns.map((u: any) => u.id)).toEqual(expect.arrayContaining(['U-1', 'U-2', 'U-4']));
    expect(p.authority_chain.find((l: any) => l.level === 'technical_reference')?.status).toBe('pending_publication');
  });
  it('Records the scope difference between the posting and the schema', () => {
    expect(run({}).conflicts[0].kind).toBe('scope_difference');
  });
  it('Legal authority is a separate layer citing Pub. L. 119-21 only generally', () => {
    const p = run({});
    expect(p.layers.legal_authority).toEqual(['LEG-1']);
    expect(p.findings.find((f: any) => f.id === 'LEG-1')!.evidence[0].pinpoint).toBe('section "COD Common Record XML Schema Version 5.0e"');
  });
});
