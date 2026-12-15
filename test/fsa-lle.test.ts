import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { FsaTraceInput, BORROWERS } from '../dist/catalog.js';

const T = 'fsa.loan-limit-exception';
const run = (a: Record<string, unknown>) => buildPacket('fsa_trace', FsaTraceInput.parse({ topic: T, ...a }));
const yes = { enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, left_program: false, time_to_credential_remaining: true };

describe('fsa_trace: Direct Loan interim exception (Loan Limit Exception)', () => {
  it('asks who is borrowing first', () => {
    const p = run({});
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask[0]).toMatch(/Who is borrowing/);
  });
  it('asks for both eligibility conditions', () => {
    const p = run({ borrower: 'graduate_or_professional_student' });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask).toHaveLength(2);
  });
  it('new limits apply when either condition fails, for every borrower', () => {
    for (const borrower of BORROWERS) {
      expect(run({ borrower, enrolled_june_30_2026: false, loan_disbursed_before_july_1_2026: true }).determination?.outcome).toBe('new_limits_apply');
      expect(run({ borrower, enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: false }).determination?.outcome).toBe('new_limits_apply');
    }
  });
  it('asks about leaving the program and time to credential once eligible', () => {
    const p = run({ borrower: 'undergraduate_student', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask).toHaveLength(2);
  });
  it('leaving the program ends the exception and cites the W/A rule', () => {
    const d = run({ borrower: 'parent_plus_for_dependent', ...yes, left_program: true }).determination!;
    expect(d.outcome).toBe('exception_ended_left_program');
    expect(d.findings).toEqual(expect.arrayContaining(['REG-ENDS', 'COD-WA']));
  });
  it('an exhausted expected time to credential ends the exception', () => {
    const d = run({ borrower: 'graduate_or_professional_student', ...yes, time_to_credential_remaining: false }).determination!;
    expect(d.outcome).toBe('exception_ended_time_to_credential');
    expect(d.findings).toEqual(expect.arrayContaining(['REG-ETC', 'FAQ-PARTIAL']));
  });
  it('graduate exception keeps Grad PLUS and the $138,500 aggregate', () => {
    const d = run({ borrower: 'graduate_or_professional_student', ...yes }).determination!;
    expect(d.outcome).toBe('exception_applies');
    expect(d.findings).toEqual(expect.arrayContaining(['REG-GRADPLUS', 'FAQ-GRADLIMITS', 'REG-LIFETIME']));
    expect(d.details.join(' ')).toMatch(/\$138,500/);
  });
  it('parent exception lifts the $20,000 annual and $65,000 aggregate limits', () => {
    const d = run({ borrower: 'parent_plus_for_dependent', ...yes }).determination!;
    expect(d.findings).toEqual(expect.arrayContaining(['REG-PARENT-ANNUAL', 'REG-PARENT-AGG']));
    expect(d.findings).not.toContain('REG-LIFETIME');
  });
  it('undergraduate exception leaves undergraduate limits unchanged', () => {
    const d = run({ borrower: 'undergraduate_student', ...yes }).determination!;
    expect(d.findings).toEqual(expect.arrayContaining(['FAQ-UG', 'REG-LIFETIME']));
    expect(d.findings).not.toContain('REG-GRADPLUS');
  });
  it('every finding a determination cites applies on its inputs, for every input combination', () => {
    const b = [true, false, undefined];
    for (const borrower of BORROWERS)
      for (const e of b) for (const l of b) for (const left of b) for (const etc of b) {
        const p = run({ borrower, enrolled_june_30_2026: e, loan_disbursed_before_july_1_2026: l, left_program: left, time_to_credential_remaining: etc });
        if (!p.determination) { expect(p.questions_to_ask.length).toBeGreaterThan(0); continue; }
        expect(p.determination.outcome).not.toBe('withheld');
        for (const id of p.determination.findings) {
          const f = p.findings.find((x: any) => x.id === id);
          expect(f?.applicability_status, `${borrower} ${id}`).toBe('applies');
        }
      }
  });
  it('conference slides are Secondary and the April logic is marked superseded', () => {
    const p = run({});
    for (const id of ['SEC-TAG', 'SEC-APRIL']) expect(p.findings.find((f: any) => f.id === id)?.label).toBe('Secondary');
    expect(p.conflicts.map((c: any) => c.id)).toEqual(expect.arrayContaining(['TXT-1', 'SUP-1']));
  });
  it('states the academic calendar dimension and its open part', () => {
    const p = run({});
    expect(p.findings.some((f: any) => f.id === 'FAQ-CAL')).toBe(true);
    expect(p.unknowns.find((u: any) => u.id === 'U-1')?.text).toMatch(/clock-hour/);
  });
  it('every regulation and guidance quote has a section pinpoint, not the whole document', () => {
    const p = run({});
    for (const f of p.findings) for (const e of f.evidence as any[]) {
      if (e.source === 'fsa.fsatc-2026-lle-part2') continue; // slides: page pinpoint only
      expect(e.pinpoint, `${f.id} ${e.quote.slice(0, 40)}`).not.toMatch(/whole document/);
    }
    const g5 = p.findings.find((f: any) => f.id === 'REG-MAJORS')!.evidence[0] as any;
    expect(g5.pinpoint).toBe('34 CFR 685.203(g)(5)');
  });
  it('refuses inputs that belong to another topic, in both directions', () => {
    expect(() => FsaTraceInput.parse({ topic: T, award_year: '2026-27' })).toThrow();
    expect(() => FsaTraceInput.parse({ topic: 'fsa.cod-50e-rollout', borrower: 'undergraduate_student' })).toThrow();
  });
});
