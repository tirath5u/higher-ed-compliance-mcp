// Regression: missing input is never an applicability match. Findings are
// applies, conditional or not_applicable, and the short answer and ripple edges
// inherit the status of the findings they rest on.
import { describe, expect, it } from 'vitest';
import { buildPacket, applicability } from '../dist/resolver.js';
import { decideIrs } from '../dist/decide.js';
import { loadSources } from '../dist/sources.js';
import { loadTopics } from '../dist/crosswalk.js';
import { IrsTraceInput, ACK_STATUSES, TRANSMISSION_TYPES, REJECTION_STAGES, INTAKES, RECORD_ISSUES, REPLACEMENT_SCOPES, REJECTED_CONTENTS } from '../dist/catalog.js';

const T = 'irs.iris-a2a-correction-vs-replacement';
const run = (a: Record<string, unknown>) => buildPacket('irs_trace', IrsTraceInput.parse({ topic: T, ...a })) as any;
const find = (p: any, id: string) => p.findings.find((f: any) => f.id === id);
const ACCEPTED_IRIS = { ack_status: 'Accepted', original_intake: 'IRIS' };

describe('regression: wrong_form_type true, false and unknown', () => {
  it('true: the two-step finding applies and the one-step-only finding is out', () => {
    for (const a of [{ wrong_form_type: true }, { record_issue: 'wrong_form_type' }]) {
      const p = run({ ...ACCEPTED_IRIS, ...a });
      expect(p.determination.outcome).toBe('two_step_correction');
      expect(find(p, 'COR-3').applicability_status).toBe('applies');
      expect(find(p, 'COR-5')).toBeUndefined();
      expect(p.short_answer).toMatch(/2-step correction/);
      expect(p.short_answer).not.toMatch(/gets a 1-step correction/);
    }
  });

  it('false: the two-step finding is not applicable and never shown beside a one-step answer', () => {
    const p = run({ ...ACCEPTED_IRIS, record_issue: 'incorrect_amounts', wrong_form_type: false });
    expect(p.determination.outcome).toBe('one_step_correction');
    expect(find(p, 'COR-3')).toBeUndefined();
    expect(p.short_answer).not.toMatch(/2-step/);
    // false alone rules out the two-step rule even before record_issue is known
    const q = run({ ...ACCEPTED_IRIS, wrong_form_type: false });
    expect(q.determination).toBeNull();
    expect(find(q, 'COR-3')).toBeUndefined();
  });

  it('a different record issue also rules the two-step finding out (the original case)', () => {
    const p = run({ ...ACCEPTED_IRIS, record_issue: 'incorrect_amounts' });
    expect(find(p, 'COR-3')).toBeUndefined();
    expect(p.short_answer_parts.map((x: any) => x.findings).flat()).not.toContain('COR-3');
  });

  it('unknown: the two-step finding is shown as conditional on record_issue, never as applying', () => {
    const p = run(ACCEPTED_IRIS);
    expect(p.determination).toBeNull();
    const f = find(p, 'COR-3');
    expect(f.applicability_status).toBe('conditional');
    expect(f.conditional_on).toEqual(['record_issue']);
    expect(p.short_answer_parts.find((x: any) => x.findings.includes('COR-3')).status).toBe('conditional');
  });
});

describe('regression: no-input trace exposes every source, each conditional rule marked', () => {
  it('lists every finding; only those with no conditions apply', () => {
    const p = run({});
    const topic = loadTopics().get(T)!;
    expect(p.findings.map((f: any) => f.id).sort()).toEqual(topic.findings.map((f: any) => f.id).sort());
    for (const f of p.findings) {
      const unconditional = !Object.keys(topic.findings.find((x: any) => x.id === f.id)!.applies_when).length;
      expect(f.applicability_status, f.id).toBe(unconditional ? 'applies' : 'conditional');
    }
  });

  it('inputs that rule a finding out drop it, and its short-answer statements and ripple edges', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' });
    // Rejected-only findings are ruled out by a Partially Accepted acknowledgement.
    for (const id of ['REP-2', 'REJ-1', 'REJ-3']) expect(find(p, id), id).toBeUndefined();
    // Accepted submissions inside it can still be corrected: correction rules stay, conditional on the intake.
    expect(find(p, 'COR-4').applicability_status).toBe('conditional');
    // An answered branch keeps only edges on findings it cites or that hold unconditionally.
    expect(p.ripple.find((e: any) => e.finding === 'COR-4')).toBeUndefined();
    expect(run({ ack_status: 'Partially Accepted' }).ripple.find((e: any) => e.finding === 'COR-4').applicability_status).toBe('conditional');
    expect(p.ripple.find((e: any) => e.finding === 'REP-4').applicability_status).toBe('applies');
    expect(p.short_answer).not.toMatch(/OriginalReceiptId in the Manifest\. If that replacement/);
    expect(p.short_answer).toMatch(/replace only the rejected submissions/);
  });

  it('the short answer qualifies rejected replacement chains', () => {
    const s = run({}).short_answer;
    expect(s).toMatch(/earliest rejected transmission, the original/);
    expect(s).toMatch(/earliest rejected submission from the original Partially Accepted transmission/);
  });
});

describe('regression: an unavailable source withholds the prose that depends on it', () => {
  it('short-answer statements and ripple edges on the failed source are withheld, the rest stays', () => {
    const src = loadSources().get('irs.p5718')!;
    const saved = src.verified;
    src.verified = false;
    src.problem = 'snapshot hash does not match manifest';
    try {
      const p = run({ ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'business_rule', rejected_content: 'information_returns_only' });
      expect(p.determination.outcome).toBe('withheld');
      const rep4 = p.short_answer_parts.find((x: any) => x.findings.includes('REP-4'));
      expect(rep4.status).toBe('withheld');
      expect(p.short_answer).not.toContain(rep4.text);
      expect(p.short_answer).toMatch(/\[Withheld: /);
      const edge = p.ripple.find((e: any) => e.finding === 'REP-4');
      expect(edge.status).toBe('source_unavailable');
      expect(edge.applicability_status).toBe('withheld');
      // LEG-3 rests on the eCFR source, which is still verified.
      expect(p.ripple.find((e: any) => e.finding === 'LEG-3').applicability_status).not.toBe('withheld');
    } finally {
      src.verified = saved;
      src.problem = undefined;
    }
  });
});

describe('regression: applicability is three-state', () => {
  const ctx = (values: Record<string, string>, excluded: Record<string, string[]> = {}) => ({ values, excluded });
  it('matches, unknown and mismatched inputs', () => {
    const w = { ack_status: ['Accepted'] };
    expect(applicability(w, ctx({ ack_status: 'Accepted' })).status).toBe('applies');
    expect(applicability(w, ctx({})).status).toBe('conditional');
    expect(applicability(w, ctx({ ack_status: 'Rejected' })).status).toBe('not_applicable');
    expect(applicability({ record_issue: ['wrong_form_type'] }, ctx({}, { record_issue: ['wrong_form_type'] })).status).toBe('not_applicable');
  });
  it('any_of takes the best alternative', () => {
    const w = { any_of: [{ ack_status: ['Rejected'], rejection_stage: ['business_rule'] }, { ack_status: ['Partially Accepted'] }] };
    expect(applicability(w, ctx({ ack_status: 'Partially Accepted' })).status).toBe('applies');
    expect(applicability(w, ctx({ ack_status: 'Rejected' }))).toEqual({ status: 'conditional', conditional_on: ['rejection_stage'] });
    expect(applicability(w, ctx({ ack_status: 'Accepted' })).status).toBe('not_applicable');
  });
});

describe('regression: no determination rests on a finding its own inputs rule out', () => {
  it('across every combination of the decision inputs', () => {
    const topic = loadTopics().get(T)!;
    const when = new Map(topic.findings.map((f: any) => [f.id, f.applies_when]));
    const opt = <X>(xs: readonly X[]) => [undefined, ...xs];
    let n = 0;
    for (const ack_status of ACK_STATUSES)
      for (const transmission_type of opt(TRANSMISSION_TYPES))
        for (const rejection_stage of opt(REJECTION_STAGES))
          for (const original_intake of opt(INTAKES))
            for (const record_issue of opt(RECORD_ISSUES))
              for (const replacement_scope of opt(REPLACEMENT_SCOPES))
                for (const rejected_content of opt(REJECTED_CONTENTS))
                  for (const replacement_already_rejected of [undefined, true, false]) {
                    const input = { topic: T, ack_status, transmission_type, rejection_stage, original_intake, record_issue, replacement_scope, rejected_content, replacement_already_rejected } as any;
                    const d = decideIrs(input);
                    if (!d.determination || d.determination.outcome === 'needs_irs_clarification') continue;
                    n++;
                    for (const id of d.determination.findings) {
                      expect(applicability(when.get(id), d.context).status, `${id} for ${JSON.stringify(d.context!.values)}`).not.toBe('not_applicable');
                    }
                  }
    expect(n).toBeGreaterThan(1000);
  }, 120000);
});

describe('prose never gives instructions the determination withholds', () => {
  it('Rejected C, XML Schema Validation Error: unresolved, and no pre-receipt resend advice in the summary', () => {
    const p = run({ ack_status: 'Rejected', transmission_type: 'C', rejection_stage: 'xml_schema_validation' });
    expect(p.determination.outcome).toBe('needs_irs_clarification');
    expect(p.short_answer).toMatch(/^Cannot resolve from the published source\./);
    expect(p.short_answer).not.toMatch(/resend it with the same TransmissionTypeCd/);
    expect(p.short_answer).not.toMatch(/fix it and resend/);
    expect(find(p, 'REJ-1')).toBeUndefined();
    expect(p.determination.findings).toEqual(['REJ-3']);
    expect(p.ripple.every((e: any) => e.in_answer)).toBe(true);
  });

  it('Accepted, wrong form, FIRE, prior IRIS correction accepted: unresolved, COR-4 conditional, no two-step instruction', () => {
    const p = run({ ack_status: 'Accepted', record_issue: 'wrong_form_type', original_intake: 'FIRE', prior_correction_accepted: true });
    expect(p.determination.outcome).toBe('needs_irs_clarification');
    expect(find(p, 'COR-4').applicability_status).toBe('conditional');
    expect(find(p, 'COR-4').conditional_on).toEqual(['unresolved_determination']);
    expect(p.short_answer).not.toMatch(/2-step/);
    expect(p.short_answer).not.toMatch(/use a correction/);
    expect(p.ripple.map((e: any) => e.finding)).not.toContain('COR-4');
  });

  it('an answer carries only statements on findings it cites or that hold unconditionally', () => {
    const p = run({ ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' });
    const cited = new Set(p.determination.findings);
    const unconditional = new Set(loadTopics().get(T)!.findings.filter((f: any) => !Object.keys(f.applies_when).length).map((f: any) => f.id));
    for (const part of p.short_answer_parts.filter((x: any) => x.in_answer)) for (const id of part.findings) expect(cited.has(id) || unconditional.has(id), id).toBe(true);
    expect(p.short_answer.startsWith(p.determination.action)).toBe(true);
  });

  it('with no determination yet, conditional statements carry their condition in the prose', () => {
    const p = run({});
    for (const part of p.short_answer_parts.filter((x: any) => x.status === 'conditional')) {
      expect(part.text).toMatch(/^If /);
      expect(p.short_answer).toContain(part.text);
    }
  });
});
