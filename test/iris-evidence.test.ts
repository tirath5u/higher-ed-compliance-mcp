// Regression: every instruction carries its own source span; the Partially
// Accepted C branch is an inference; the two-step correction keeps the one-step
// requirements; repeated corrections ask before reusing alternate intake identifiers.
import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { decideIrs } from '../dist/decide.js';
import { IrsTraceInput, ACK_STATUSES, TRANSMISSION_TYPES, REJECTION_STAGES, INTAKES, RECORD_ISSUES, REPLACEMENT_SCOPES, REJECTED_CONTENTS } from '../dist/catalog.js';

const T = 'irs.iris-a2a-correction-vs-replacement';
const run = (a: Record<string, unknown>) => buildPacket('irs_trace', IrsTraceInput.parse({ topic: T, ...a })) as any;
const ev = (p: any, re: RegExp) => p.determination.detail_evidence.find((d: any) => re.test(d.detail));

describe('regression: every instruction line carries a verified source span', () => {
  it('across every combination of the decision inputs', () => {
    const opt = <X>(xs: readonly X[]) => [undefined, ...xs];
    const outcomes = new Map<string, any>();
    for (const ack_status of ACK_STATUSES)
      for (const transmission_type of opt(TRANSMISSION_TYPES))
        for (const rejection_stage of opt(REJECTION_STAGES))
          for (const original_intake of opt(INTAKES))
            for (const record_issue of opt(RECORD_ISSUES))
              for (const replacement_scope of opt(REPLACEMENT_SCOPES))
                for (const rejected_content of opt(REJECTED_CONTENTS))
                  for (const replacement_already_rejected of [undefined, true])
                    for (const prior_correction_accepted of [undefined, true, false]) {
                      const input = { topic: T, ack_status, transmission_type, rejection_stage, original_intake, record_issue, replacement_scope, rejected_content, replacement_already_rejected, prior_correction_accepted };
                      const d = decideIrs(input as any).determination;
                      if (!d || d.outcome === 'needs_irs_clarification') continue;
                      const key = d.outcome + '|' + d.details.join('|');
                      if (!outcomes.has(key)) outcomes.set(key, input);
                    }
    expect(outcomes.size).toBeGreaterThan(20);
    for (const input of outcomes.values()) {
      const p = buildPacket('irs_trace', input as any) as any;
      expect(p.determination.detail_evidence.length).toBe(p.determination.details.length);
      for (const d of p.determination.detail_evidence) {
        expect(d.spans.length, d.detail).toBeGreaterThan(0);
        for (const s of d.spans) {
          expect(s.verified, `${d.detail} -> ${s.finding}: ${s.quote.slice(0, 50)}`).toBe(true);
          expect([...p.determination.findings, ...(p.determination.background ?? [])], `${d.detail} cites ${s.finding}`).toContain(s.finding);
          if ((p.determination.background ?? []).includes(s.finding)) expect(p.findings.find((f: any) => f.id === s.finding).applicability_status, s.finding).toBe('conditional');
        }
      }
    }
  }, 180000);
});

describe('regression: the missing evidence is now quoted', () => {
  const ONE_STEP = { ack_status: 'Accepted', original_intake: 'IRIS', record_issue: 'incorrect_amounts' };
  it('IssuerDetail clause backs the same-issuer instruction', () => {
    const d = ev(run(ONE_STEP), /IssuerDetail/);
    expect(d.spans.map((s: any) => s.quote).join(' ')).toContain('IssuerDetail in the SubmissionHeader must be the same as the original submission');
    expect(d.spans[0].pinpoint).toMatch(/PDF page 55/);
  });
  it('the Third Party enumeration backs OtherIntakeSystemNm "Third Party"', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'Third Party', record_issue: 'incorrect_amounts', prior_correction_accepted: false });
    const d = ev(p, /OtherIntakeSystemNm "Third Party"/);
    expect(d.spans.map((s: any) => s.quote).join(' ')).toContain('the value "Third Party" must be used');
    expect(d.spans.find((s: any) => /Third Party/.test(s.quote)).pinpoint).toMatch(/^Sec\. 6\.5\.2, PDF page 62/);
  });
  it('replacement identifier requirements come from the 6.3.1 and 6.4 lists', () => {
    const whole = run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'business_rule', rejected_content: 'information_returns_only' });
    expect(ev(whole, /new UniqueTransmissionId/).spans[0].pinpoint).toMatch(/^Sec\. 6\.3\.1, PDF page 59/);
    const subs = run({ ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' });
    expect(ev(subs, /new UniqueTransmissionId/).spans[0].pinpoint).toMatch(/^Sec\. 6\.4, PDF page 60/);
    expect(ev(subs, /duplicate replacement/).spans.map((s: any) => s.quote).join(' ')).toContain('duplicate replacement submission(s)');
  });
});

describe('regression: the Partially Accepted correction branch is an inference', () => {
  it('is labeled Inferred, cites REP-6, and describes the existing correction stage, not a universal one-step rule', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'C' });
    expect(p.determination.outcome).toBe('resend_as_correction');
    expect(p.determination.basis).toBe('inferred');
    expect(p.determination.action).toMatch(/^Inferred: /);
    expect(p.determination.findings).toContain('REP-6');
    expect(p.findings.find((f: any) => f.id === 'REP-6').label).toBe('Inferred');
    expect(ev(p, /TransmissionTypeCd C/).label).toBe('Inferred');
    const stage = ev(p, /procedure it was filed under/);
    expect(stage.label).toBe('Inferred');
    expect(stage.detail).toContain('a 1-step correction (0 for all amounts if the return should not have been filed), or, only if the record was filed on the wrong form type, Step 1 of the 2-step correction');
    expect(p.determination.details.join(' ')).not.toMatch(/Follow the 1-step correction procedures/);
    // accepted-stand inference cites Sec. 5 (p. 53) and Sec. 6.2.1 (p. 57)
    const stand = ev(p, /accepted corrections in the same transmission stand/);
    expect(stand.label).toBe('Inferred');
    expect(stand.spans.map((s: any) => s.pinpoint).join(' ')).toMatch(/Sec. 5, PDF page 53/);
    expect(stand.spans.map((s: any) => s.pinpoint).join(' ')).toMatch(/Sec. 6.2.1, PDF page 57/);
  });
  it('the Rejected correction branch stays verified', () => {
    const p = run({ ack_status: 'Rejected', transmission_type: 'C', rejection_stage: 'business_rule', rejected_content: 'information_returns_only' });
    expect(p.determination.basis).toBe('verified');
    expect(p.determination.findings).not.toContain('REP-6');
  });
});

describe('regression: the first two-step correction keeps the one-step requirements', () => {
  it('Step 1 carries complete record, CorrectedInd, same IssuerDetail and the identifiers', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'IRIS', record_issue: 'wrong_form_type' });
    const step1 = p.determination.details.filter((d: string) => d.startsWith('Step 1'));
    for (const re of [/TransmissionTypeCd C/, /same IssuerDetail/, /complete record/, /CorrectedInd 1/, /UniqueRecordId/, /0 in all payment amounts/]) expect(step1.join(' | ')).toMatch(re);
    expect(p.determination.details.join(' | ')).toMatch(/Step 2: .*correct form type/);
  });
});

describe('regression: repeated corrections', () => {
  it('FIRE or third-party original: asks whether IRIS already accepted a correction', () => {
    for (const intake of ['FIRE', 'Third Party']) {
      const p = run({ ack_status: 'Accepted', original_intake: intake, record_issue: 'incorrect_amounts' });
      expect(p.determination).toBeNull();
      expect(p.questions_to_ask[0]).toMatch(/already accepted an earlier correction/);
    }
  });
  it('an accepted IRIS correction already exists: cannot resolve, U-7, no contact instructions', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'FIRE', record_issue: 'incorrect_amounts', prior_correction_accepted: true });
    expect(p.determination.outcome).toBe('needs_irs_clarification');
    expect(p.determination.details.join(' ')).toMatch(/Open question: /);
    expect(p.determination.details.join(' ')).not.toMatch(/contact|help desk|email/i);
    expect(p.unknowns.map((u: any) => u.id)).toContain('U-7');
  });
  it('IRIS original: the most recently accepted correction, or the original record', () => {
    expect(run({ ack_status: 'Accepted', original_intake: 'IRIS', record_issue: 'incorrect_amounts', prior_correction_accepted: true }).determination.details.join(' ')).toMatch(/most recently accepted correction/);
    expect(run({ ack_status: 'Accepted', original_intake: 'IRIS', record_issue: 'incorrect_amounts', prior_correction_accepted: false }).determination.details.join(' ')).toMatch(/UniqueRecordId \(ReceiptId\|SubmissionId\|RecordId\) of the original record$/m);
  });
});
