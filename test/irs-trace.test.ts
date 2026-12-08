import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { IrsTraceInput } from '../dist/catalog.js';

const T = 'irs.iris-a2a-correction-vs-replacement';
const run = (a: Record<string, unknown>) => buildPacket('irs_trace', IrsTraceInput.parse({ topic: T, ...a }));
const details = (p: any) => p.determination!.details.join(' | ');
const IR = { rejected_content: 'information_returns_only' };

describe('irs_trace: core paths (golden 13 and 18)', () => {
  it('Partially Accepted original: replace only rejected submissions with OriginalUniqueSubmissionId', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'O', ...IR });
    expect(p.determination?.outcome).toBe('replace_rejected_submissions');
    expect(details(p)).toContain('TransmissionTypeCd R');
    expect(details(p)).toContain('OriginalUniqueSubmissionId');
    expect(details(p)).toContain('Do not include OriginalReceiptId');
    expect(details(p)).toContain('60 days');
  });

  it('Rejected original after receipt: replace the whole transmission with OriginalReceiptId', () => {
    const p = run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'business_rule', ...IR });
    expect(p.determination?.outcome).toBe('replace_transmission');
    expect(details(p)).toContain('OriginalReceiptId in the Manifest = Receipt ID of the rejected transmission');
  });

  it('Rejected correction is resent as a correction (type stays C)', () => {
    expect(run({ ack_status: 'Rejected', transmission_type: 'C', rejection_stage: 'business_rule', ...IR }).determination?.outcome).toBe('resend_as_correction');
  });

  it('Pre-receipt rejection: resend with the same type, 100 MB limit inclusive', () => {
    const p = run({ ack_status: 'Rejected', transmission_type: 'C', rejection_stage: 'pre_receipt' });
    expect(p.determination?.outcome).toBe('resend_same_type');
    expect(details(p)).toContain('must not exceed 100 MB');
  });

  it('Accepted FIRE record with a real error: OtherIntakeSystemInd true, no UniqueRecordId', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'FIRE', record_issue: 'incorrect_amounts', prior_correction_accepted: false });
    expect(details(p)).toContain('OtherIntakeSystemInd "true"');
    expect(details(p)).toContain('OtherIntakeSystemNm "FIRE"');
    expect(details(p)).toContain('Do not send a UniqueRecordId');
  });

  it('Wrong form type: two-step correction (record_issue and deprecated alias agree)', () => {
    expect(run({ ack_status: 'Accepted with Errors', original_intake: 'IRIS', record_issue: 'wrong_form_type' }).determination?.outcome).toBe('two_step_correction');
    expect(run({ ack_status: 'Accepted with Errors', original_intake: 'IRIS', wrong_form_type: true }).determination?.outcome).toBe('two_step_correction');
  });

  it('Contradictory alias inputs are questioned, not guessed', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'IRIS', wrong_form_type: true, record_issue: 'incorrect_amounts' });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask[0]).toMatch(/wrong_form_type/);
  });

  it('Missing inputs that change the answer produce questions', () => {
    expect(run({}).questions_to_ask.length).toBe(1);
    const r = run({ ack_status: 'Rejected' });
    expect(r.determination).toBeNull();
    expect(r.questions_to_ask.length).toBe(2);
    expect(run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'business_rule' }).questions_to_ask[0]).toMatch(/Form 8809/);
  });

  it('Layers stay separate and pinpoints name Pub 5718 sections and pages', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'O', ...IR });
    expect(p.layers.legal_authority).toContain('LEG-1');
    expect(p.layers.schema_syntax).toEqual([]);
    expect(p.findings.find((f: any) => f.id === 'REP-3')!.evidence[2].pinpoint).toMatch(/^Sec\. 6\.4\.1, PDF page 60/);
    expect(p.findings.find((f: any) => f.id === 'REP-4')!.evidence[0].pinpoint).toMatch(/^Sec\. 6\.3, PDF page 58/);
    const scope = run({}).findings.find((f: any) => f.id === 'SCOPE-1')!;
    expect(scope.evidence[0].pinpoint).toMatch(/^What's New for Tax Year 2026, PDF page 5/);
  });
});

describe('regression: Form 8809-only rejection inside a Partially Accepted transmission', () => {
  it('Partially Accepted original with only 8809 rejected: refile as original, never a replacement', () => {
    for (const a of [{ rejected_content: 'form_8809_only' }, { form_8809_only: true }]) {
      const p = run({ ack_status: 'Partially Accepted', transmission_type: 'O', ...a });
      expect(p.determination?.outcome).toBe('refile_original_8809');
      expect(details(p)).toContain('new original transmission (TransmissionTypeCd O)');
      expect(details(p)).not.toContain('OriginalUniqueSubmissionId');
      expect(p.determination!.findings).toEqual(['EXT-1']);
    }
  });

  it('Mixed rejected groups: refile the 8809 group as original and replace the other rejected submissions', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'mixed' });
    expect(p.determination?.outcome).toBe('refile_8809_and_replace_rejected_submissions');
    expect(details(p)).toContain('new original transmission (TransmissionTypeCd O)');
    expect(details(p)).toContain('OriginalUniqueSubmissionId');
    expect(p.determination!.findings).toEqual(expect.arrayContaining(['EXT-1', 'REP-3']));
  });

  it('Fully Rejected 8809-only: refile as original', () => {
    expect(run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'business_rule', rejected_content: 'form_8809_only' }).determination?.outcome).toBe('refile_original_8809');
  });

  it('Fully Rejected mixed transmission: withheld pending IRS (U-6)', () => {
    const p = run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'business_rule', rejected_content: 'mixed' });
    expect(p.determination?.outcome).toBe('needs_irs_clarification');
    expect(p.unknowns.map((u: any) => u.id)).toContain('U-6');
  });

  it('EXT-1 cites the Sec. 6.3 exception and Sec. 7 extension rule verbatim', () => {
    const f = run({}).findings.find((x: any) => x.id === 'EXT-1')!;
    expect(f.status).toBe('supported');
    expect(f.evidence[0].pinpoint).toMatch(/^Sec\. 6\.3, PDF page 58/);
    expect(f.evidence[1].pinpoint).toMatch(/PDF page 62/);
  });
});

describe('regression: XML Schema Validation Error wording conflict', () => {
  it('Rejected original: resend as original (both Sec. 6.2 readings agree)', () => {
    const p = run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'xml_schema_validation' });
    expect(p.determination?.outcome).toBe('resend_as_original');
    expect(details(p)).toContain('Do not send a replacement (R)');
  });

  it('Rejected correction or replacement: withheld, conflict surfaced, IRS question recorded', () => {
    for (const t of ['C', 'R']) {
      const p = run({ ack_status: 'Rejected', transmission_type: t, rejection_stage: 'xml_schema_validation' });
      expect(p.determination?.outcome, t).toBe('needs_irs_clarification');
      expect(p.determination!.action).toMatch(/^Cannot resolve from the published source./);
      expect(details(p)).toContain('Issue: ');
      expect(details(p)).toContain('Open question: ');
      expect(details(p)).not.toMatch(/contact|help desk|email/i);
      expect(p.conflicts.map((c: any) => c.id)).toContain('CONF-1');
      expect(p.unknowns.find((u: any) => u.id === 'U-4')!.status).toBe('conflicting');
    }
  });

  it('Pre-receipt and schema-validation rejections are distinct findings', () => {
    const pre = run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'pre_receipt' });
    expect(pre.determination!.findings).toEqual(['REJ-1']);
    const xsd = run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'xml_schema_validation' });
    expect(xsd.determination!.findings).toContain('REJ-3');
  });
});

// Pub 5718 Sec. 6.3 (REP-4): the 60 days run from the rejected status of the ORIGINAL transmission.
// A later rejected replacement must not read as starting a new period.
function expectOriginalAnchor(p: any) {
  expect(details(p)).toContain('within 60 days after the rejected status of the original transmission became available');
  expect(details(p)).not.toMatch(/after the rejected status became available/);
  expect(details(p)).not.toMatch(/restart|new 60-day|60 days from the replacement/i);
  expect(p.determination!.findings).toContain('REP-4');
}

describe('regression: rejected replacement chains use the right identifier', () => {
  const base = { ack_status: 'Rejected', transmission_type: 'R', rejection_stage: 'business_rule', ...IR };

  it('asks which chain applies when unknown', () => {
    const p = run(base);
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask[0]).toMatch(/whole rejected transmission, or rejected submissions/);
  });

  it('submission chain from a Partially Accepted original: earliest OriginalUniqueSubmissionId, no OriginalReceiptId', () => {
    const p = run({ ...base, replacement_scope: 'submissions' });
    expect(p.determination?.outcome).toBe('replace_submission_chain');
    expect(details(p)).toContain('OriginalUniqueSubmissionId in each replacement SubmissionHeader = UniqueSubmissionId of the EARLIEST rejected submission');
    expect(details(p)).toContain('Do not include OriginalReceiptId');
    expect(details(p)).not.toMatch(/OriginalReceiptId in the Manifest =/);
    expect(p.determination!.findings).toContain('REP-5');
    expectOriginalAnchor(p);
  });

  it('whole-transmission chain: earliest original OriginalReceiptId, no OriginalUniqueSubmissionId', () => {
    const p = run({ ...base, replacement_scope: 'whole_transmission' });
    expect(p.determination?.outcome).toBe('replace_transmission');
    expect(details(p)).toContain('EARLIEST rejected transmission in the chain (the one with TransmissionTypeCd O)');
    expect(details(p)).toContain('Do not include OriginalUniqueSubmissionId');
    expectOriginalAnchor(p);
  });

  it('Partially Accepted submission-replacement transmission also follows the Sec. 6.4.2 chain', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'R', replacement_scope: 'submissions', ...IR });
    expect(p.determination?.outcome).toBe('replace_submission_chain');
  });

  it('Partially Accepted whole-transmission replacement: withheld pending IRS (U-5)', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'R', replacement_scope: 'whole_transmission', ...IR });
    expect(p.determination?.outcome).toBe('needs_irs_clarification');
    expect(p.unknowns.map((u: any) => u.id)).toContain('U-5');
    // ask which replacement procedure applies before assuming an identifier.
    expect(details(p)).toMatch(/Open question: .*which replacement procedure applies.*then which identifier goes in which block/);
    expect(p.unknowns.find((u: any) => u.id === 'U-5').text).toMatch(/which replacement procedure applies/);
  });

  it('REP-5 quotes the Sec. 6.4.2 identifier and prohibition bullets with page pinpoints', () => {
    const f = run({}).findings.find((x: any) => x.id === 'REP-5')!;
    expect(f.status).toBe('supported');
    expect(f.evidence.map((e: any) => e.pinpoint).join(' ')).toMatch(/Sec\. 6\.4\.2, PDF page 61/);
  });
});

describe('regression: an accepted transmission alone does not trigger a correction', () => {
  it('asks about the specific record when record_issue is missing', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'IRIS' });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask[0]).toMatch(/specific accepted record/);
  });

  it('clean accepted record: no action', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'IRIS', record_issue: 'none' });
    expect(p.determination?.outcome).toBe('no_action');
    expect(p.determination!.findings).toContain('COR-6');
  });

  it('Accepted with Errors and no record error: no action, but review the ack list; Report Error headers cannot be corrected', () => {
    const p = run({ ack_status: 'Accepted with Errors', record_issue: 'none' });
    expect(p.determination?.outcome).toBe('no_action');
    expect(details(p)).toContain('Report Error');
    expect(p.determination!.findings).toContain('ACK-1');
  });

  it('accepted record with a real error: one-step correction with UniqueRecordId', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'IRIS', record_issue: 'incorrect_name_or_tin' });
    expect(p.determination?.outcome).toBe('one_step_correction');
    expect(details(p)).toContain('UniqueRecordId (ReceiptId|SubmissionId|RecordId)');
  });

  it('return filed for the wrong recipient: one-step correction with zero amounts', () => {
    const p = run({ ack_status: 'Accepted', original_intake: 'IRIS', record_issue: 'should_not_have_been_filed' });
    expect(p.determination?.outcome).toBe('one_step_correction_zero_amounts');
    expect(details(p)).toContain('All amounts 0');
    expect(p.determination!.findings).toContain('COR-5');
  });
});

describe('documented smoke test (docs/INSTALL.md Sec. 3 item 2) matches the source', () => {
  it('Partially Accepted original with rejected information returns: header OriginalUniqueSubmissionId = rejected UniqueSubmissionId, no OriginalReceiptId', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' });
    expect(p.determination?.outcome).toBe('replace_rejected_submissions');
    expect(p.determination!.details).toContain('OriginalUniqueSubmissionId in each replacement SubmissionHeader = UniqueSubmissionId of the rejected submission');
    expect(details(p)).not.toMatch(/OriginalReceiptId in the Manifest =/);
    const rep3 = p.findings.find((f: any) => f.id === 'REP-3')!;
    const pins = rep3.evidence.map((e: any) => e.pinpoint);
    expect(pins).toEqual(expect.arrayContaining([expect.stringMatching(/^Sec. 6.3, PDF page 58/), expect.stringMatching(/^Sec. 6.4, PDF page 60/), expect.stringMatching(/^Sec. 6.4.1, PDF page 60/)]));
    expect(p.conflicts.map((c: any) => c.id)).toContain('CONF-2');
  });
});
