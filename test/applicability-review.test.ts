// Regressions: applicability by record issue, the LEG-3 claim and the intake question.
import { describe, expect, it } from 'vitest';
import { buildPacket, applicability } from '../dist/resolver.js';
import { decideIrs } from '../dist/decide.js';
import { loadTopics } from '../dist/crosswalk.js';
import { IrsTraceInput, ACK_STATUSES, TRANSMISSION_TYPES, REJECTION_STAGES, INTAKES, RECORD_ISSUES, REPLACEMENT_SCOPES, REJECTED_CONTENTS } from '../dist/catalog.js';

const T = 'irs.iris-a2a-correction-vs-replacement';
const run = (a: Record<string, unknown>) => buildPacket('irs_trace', IrsTraceInput.parse({ topic: T, ...a })) as any;
const find = (p: any, id: string) => p.findings.find((f: any) => f.id === id);
const PA_C = { ack_status: 'Partially Accepted', transmission_type: 'C' };
const topic = loadTopics().get(T)!;
const unconditional = new Set(topic.findings.filter((f: any) => !Object.keys(f.applies_when).length).map((f: any) => f.id));

// Every short-answer statement and ripple edge shown in an answer rests on cited or unconditional findings.
const answerIsGated = (p: any) => {
  const cited = new Set(p.determination.findings);
  for (const x of [...p.short_answer_parts, ...p.ripple].filter((x: any) => x.in_answer)) {
    for (const id of x.findings ?? [x.finding]) expect(cited.has(id) || unconditional.has(id), id).toBe(true);
  }
};

describe('a Partially Accepted correction transmission, by record issue', () => {
  it('incorrect amounts: the 2-step finding is ruled out and appears nowhere', () => {
    const p = run({ ...PA_C, record_issue: 'incorrect_amounts' });
    expect(p.determination.outcome).toBe('resend_as_correction');
    expect(p.determination.findings).toEqual(['REP-6', 'COR-2']);
    expect(p.determination.background).toBeUndefined();
    expect(find(p, 'COR-3')).toBeUndefined();
    expect(p.determination.details.join(' ')).toMatch(/as a 1-step correction/);
    expect(p.determination.details.join(' ')).not.toMatch(/2-step/);
    expect(p.short_answer).not.toMatch(/2-step/);
    expect(p.short_answer_parts.find((x: any) => x.findings.includes('COR-3'))).toBeUndefined();
    expect(p.ripple.map((e: any) => e.finding)).not.toContain('COR-3');
    answerIsGated(p);
  });

  it('wrong form type: the 2-step finding applies, is cited, and its statement is in the answer', () => {
    const p = run({ ...PA_C, record_issue: 'wrong_form_type' });
    expect(p.determination.findings).toEqual(['REP-6', 'COR-2', 'COR-3']);
    expect(find(p, 'COR-3').applicability_status).toBe('applies');
    expect(p.determination.details.join(' ')).toMatch(/Step 1 of the 2-step correction/);
    expect(p.short_answer).toMatch(/file a 2-step correction/);
    answerIsGated(p);
  });

  it('record issue unknown: the 2-step finding is conditional background only', () => {
    const p = run(PA_C);
    expect(p.determination.findings).toEqual(['REP-6', 'COR-2']);
    expect(p.determination.background).toEqual(['COR-3', 'COR-5']);
    expect(find(p, 'COR-3')).toMatchObject({ applicability_status: 'conditional', conditional_on: ['record_issue'] });
    expect(p.determination.details.join(' ')).toMatch(/only if the record was filed on the wrong form type/);
    expect(p.short_answer).not.toMatch(/2-step/);
    expect(p.short_answer_parts.find((x: any) => x.findings.includes('COR-3'))).toMatchObject({ status: 'conditional', in_answer: false });
    answerIsGated(p);
  });

  it('record issue none is a contradiction for a correction transmission, so it asks', () => {
    const p = run({ ...PA_C, record_issue: 'none' });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask.join(' ')).toMatch(/What were they correcting/);
  });

  it('the unresolved U-7 wrong-form packet keeps COR-3 as background, never applying', () => {
    const p = run({ ack_status: 'Accepted', record_issue: 'wrong_form_type', original_intake: 'FIRE', prior_correction_accepted: true });
    expect(p.determination.outcome).toBe('needs_irs_clarification');
    expect(find(p, 'COR-3')).toMatchObject({ applicability_status: 'conditional', conditional_on: ['unresolved_determination'] });
    for (const f of p.findings.filter((x: any) => x.applicability_status === 'applies')) expect(unconditional.has(f.id), f.id).toBe(true);
    expect(p.short_answer).not.toMatch(/2-step/);
  });
});

describe('citation never makes a finding applicable, across every input combination', () => {
  it('cited findings apply on their own conditions; background is conditional; COR-3 only for a wrong form type', () => {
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
                  for (const replacement_already_rejected of [undefined, true, false])
                    for (const prior_correction_accepted of [undefined, true, false]) {
                      const input = { topic: T, ack_status, transmission_type, rejection_stage, original_intake, record_issue, replacement_scope, rejected_content, replacement_already_rejected, prior_correction_accepted } as any;
                      const d = decideIrs(input);
                      if (!d.determination || d.determination.outcome === 'needs_irs_clarification') continue;
                      n++;
                      const tag = JSON.stringify(d.context!.values);
                      for (const id of d.determination.findings) expect(applicability(when.get(id), d.context).status, `${id} ${tag}`).toBe('applies');
                      for (const id of d.determination.background ?? []) expect(applicability(when.get(id), d.context).status, `${id} ${tag}`).toBe('conditional');
                      if (record_issue && record_issue !== 'wrong_form_type') {
                        expect(d.determination.findings, tag).not.toContain('COR-3');
                        expect(d.determination.background ?? [], tag).not.toContain('COR-3');
                        expect(d.determination.details.join(' '), tag).not.toMatch(/2-step/);
                      }
                    }
    expect(n).toBeGreaterThan(50000);
  }, 240000);

  it('a finding scoped to some record issues in one alternative is scoped in every alternative', () => {
    // The earlier defect: COR-3 named wrong_form_type in one alternative and had a second with no record_issue at all.
    const issues = RECORD_ISSUES.filter((x) => x !== 'none');
    for (const f of topic.findings as any[]) {
      const alts: Record<string, string[]>[] = 'any_of' in f.applies_when ? f.applies_when.any_of : [f.applies_when];
      const scoped = alts.some((w) => w.record_issue && issues.some((x) => !w.record_issue.includes(x)));
      if (scoped) for (const w of alts) expect(w.record_issue, f.id).toBeDefined();
    }
  });
});

describe('LEG-3 states only the two cases the regulation states', () => {
  it('the finding and the summary carry no blanket medium rule', () => {
    const leg3 = topic.findings.find((f: any) => f.id === 'LEG-3')!;
    expect(leg3.claim).not.toMatch(/follows the medium/);
    expect(leg3.claim).toMatch(/^The regulation states two cases\. If an original information return covered by 26 CFR 301\.6011-2\(b\) had to be filed electronically, the correction must be filed electronically\. If the original was permitted on paper and filed on paper, the correction must be filed on paper\.$/);
    const p = run({});
    expect(find(p, 'LEG-3').claim).toBe(leg3.claim);
    expect(p.short_answer).not.toMatch(/follows the medium/);
    expect(p.short_answer).toMatch(/If an original had to be filed electronically, its correction is filed electronically; if an original was permitted on paper and filed on paper, its correction is filed on paper\./);
  });
});

describe('the intake question does not assume an IRIS UniqueRecordId for U-7', () => {
  it('asks only whether an earlier correction was accepted', () => {
    const p = run({ ack_status: 'Accepted', record_issue: 'incorrect_amounts', original_intake: 'FIRE' });
    expect(p.questions_to_ask).toEqual(['Has IRIS already accepted an earlier correction of this record?']);
    expect(p.questions_to_ask.join(' ')).not.toMatch(/UniqueRecordId/);
  });
});
