import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { FsaTraceInput, BORROWERS } from '../dist/catalog.js';

const T = 'fsa.loan-limit-exception';
const run = (a: Record<string, unknown>) => buildPacket('fsa_trace', FsaTraceInput.parse({ topic: T, ...a }));
const yes = { enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, left_program: false, time_to_credential_remaining: true };
const B = [true, false, undefined] as const;
const allStates = () => {
  const out: Record<string, unknown>[] = [];
  for (const borrower of BORROWERS) for (const e of B) for (const l of B) for (const left of B) for (const etc of B)
    out.push({ borrower, enrolled_june_30_2026: e, loan_disbursed_before_july_1_2026: l, left_program: left, time_to_credential_remaining: etc });
  return out;
};
/** Findings that state a legacy benefit: they hold only once the exception is established. */
const BENEFITS = ['REG-GRADPLUS', 'REG-PARENT-ANNUAL', 'REG-PARENT-AGG', 'REG-LIFETIME', 'FAQ-GRADLIMITS', 'HB-HEALTH', 'HB-AMOUNT', 'FAQ-PARENTLIMITS', 'FAQ-UG'];
const DENIED = new Set(['new_limits_apply', 'exception_ended_left_program', 'exception_ended_time_to_credential']);

// Exact pinpoint for every evidence entry, checked by hand against the sources.
const PINS: Record<string, string[]> = {
  "STAT-1": [
    "20 U.S.C. 1087e(a)(8)(A)",
    "20 U.S.C. 1087e(a)(8)(A)",
    "20 U.S.C. 1087e(a)(8)(A)",
    "20 U.S.C. 1087e(a)(8)(C)"
  ],
  "REG-ETC": [
    "34 CFR 685.102(b) \"Expected time to credential\""
  ],
  "REG-GRADPLUS": [
    "34 CFR 685.200(b)(2)(ii)"
  ],
  "REG-PARENT-ANNUAL": [
    "34 CFR 685.203(f)(2)(i)",
    "34 CFR 685.203(f)(2)(ii)",
    "34 CFR 685.203(f)(2)(ii)",
    "regulatory text, amendments to 34 CFR 685.203"
  ],
  "REG-PARENT-AGG": [
    "34 CFR 685.203(g)(2)",
    "34 CFR 685.203(g)(3)",
    "34 CFR 685.203(g)(3)"
  ],
  "REG-LIFETIME": [
    "34 CFR 685.203(j)(2)",
    "34 CFR 685.203(j)(3)",
    "34 CFR 685.203(j)(3)"
  ],
  "REG-ENDS": [
    "34 CFR 685.200(b)(3)",
    "34 CFR 685.203(f)(2)(iii)",
    "34 CFR 685.203(g)(4)",
    "34 CFR 685.203(j)(4)"
  ],
  "REG-MAJORS": [
    "34 CFR 685.203(f)(2)(iv)",
    "34 CFR 685.203(g)(5)"
  ],
  "FR-MADE": [
    "preamble, interim exception discussion",
    "DATES"
  ],
  "FAQ-COND": [
    "IE-Q2, PDF page 2",
    "IE-Q6, PDF page 3"
  ],
  "FAQ-PARENTVIA": [
    "IE-Q5, PDF page 2",
    "section \"Parent PLUS Loans\", paragraph \"Beginning July 1, 2026\""
  ],
  "FAQ-MADE": [
    "IE-Q13, PDF page 4"
  ],
  "FAQ-OPTOUT": [
    "IE-Q9, PDF page 3",
    "IE-Q9, PDF page 4"
  ],
  "FAQ-ANYLOAN": [
    "IE-Q10, PDF page 4"
  ],
  "FAQ-GRADLIMITS": [
    "IE-Q1, PDF page 1"
  ],
  "HB-HEALTH": [
    "GPSLL-Q6, PDF page 16",
    "section \"Higher Aggregate Loan Limit for Certain Health Professions Students\"",
    "section \"Higher Aggregate Loan Limit for Certain Health Professions Students\""
  ],
  "HB-AMOUNT": [
    "section \"Graduate or Professional Direct PLUS Loans\""
  ],
  "FAQ-PARENTLIMITS": [
    "IE-Q1, PDF page 1"
  ],
  "FAQ-UG": [
    "IE-Q1, PDF page 1"
  ],
  "FAQ-MAJORS": [
    "IE-Q4, PDF page 2"
  ],
  "FAQ-LOA": [
    "IE-Q3, PDF page 2",
    "section \"Definition of Expected Time to Credential\""
  ],
  "FAQ-TEACHOUT": [
    "IE-Q12, PDF page 4"
  ],
  "FAQ-DUAL": [
    "IE-Q16, PDF page 5"
  ],
  "COD-CIP": [
    "IE-Q16, PDF page 5"
  ],
  "FAQ-CAL": [
    "ETC-Q2, PDF page 8"
  ],
  "HB-ETC": [
    "section \"Definition of Expected Time to Credential\"",
    "section \"Definition of Expected Time to Credential\"",
    "section \"Definition of Expected Time to Credential\""
  ],
  "FAQ-PARTIAL": [
    "ETC-Q3, PDF page 8"
  ],
  "FAQ-OVERRIDE": [
    "IE-Q19, PDF page 6"
  ],
  "COD-FLAG": [
    "IE-Q7, PDF page 3",
    "IE-Q7, PDF page 3"
  ],
  "COD-JUNE": [
    "section \"Changes to the Loan Limit Exception\", PDF page 2",
    "section \"Changes to the Loan Limit Exception\", PDF page 2",
    "section \"Changes to the Loan Limit Exception\", PDF page 2",
    "section \"Changes to the Loan Limit Exception\", PDF page 2"
  ],
  "COD-ESED": [
    "update note of July 31, 2026",
    "update note of July 31, 2026"
  ],
  "COD-WA": [
    "section \"Changes to the Loan Limit Exception\", PDF page 2"
  ],
  "NSLDS-1": [
    "section \"NSLDS Academic Levels Updates\"",
    "section \"NSLDS Academic Levels Updates\""
  ],
  "SEC-TAG": [
    "PDF page 10"
  ],
  "SEC-APRIL": [
    "PDF page 10"
  ]
};

describe('fsa_trace: Direct Loan interim exception (Loan Limit Exception)', () => {
  it('asks who is borrowing first', () => {
    const p = run({});
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask[0]).toMatch(/Who is borrowing/);
  });
  it('asks for both eligibility conditions when neither is known', () => {
    const p = run({ borrower: 'graduate_or_professional_student' });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask).toHaveLength(2);
  });
  it('decides new limits as soon as one condition is false, without asking for the other facts', () => {
    for (const borrower of BORROWERS) {
      for (const a of [{ enrolled_june_30_2026: false }, { loan_disbursed_before_july_1_2026: false }, { enrolled_june_30_2026: false, loan_disbursed_before_july_1_2026: true }, { enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: false }]) {
        const p = run({ borrower, ...a });
        expect(p.determination?.outcome, JSON.stringify(a)).toBe('new_limits_apply');
        expect(p.questions_to_ask).toHaveLength(0);
      }
    }
  });
  it('a confirmed departure ends the exception without asking about time remaining', () => {
    const d = run({ borrower: 'parent_plus_for_dependent', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, left_program: true }).determination!;
    expect(d.outcome).toBe('exception_ended_left_program');
    expect(d.findings).toEqual(expect.arrayContaining(['REG-ENDS', 'COD-WA', 'FAQ-LOA', 'FAQ-TEACHOUT', 'FAQ-DUAL']));
  });
  it('an exhausted expected time to credential ends the exception without asking about departure', () => {
    const d = run({ borrower: 'graduate_or_professional_student', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, time_to_credential_remaining: false }).determination!;
    expect(d.outcome).toBe('exception_ended_time_to_credential');
    expect(d.findings).toEqual(expect.arrayContaining(['REG-ETC', 'HB-ETC', 'FAQ-PARTIAL']));
  });
  it('asks about departure with the not-leaving cases spelled out', () => {
    const p = run({ borrower: 'undergraduate_student', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true });
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask).toHaveLength(2);
    expect(p.questions_to_ask[0]).toMatch(/leave of absence.*teach-out.*dually enrolled.*change of major/);
  });
  it('graduate exception: Grad PLUS, standard limits labeled as standard, health professions and amount caveats', () => {
    const d = run({ borrower: 'graduate_or_professional_student', ...yes }).determination!;
    expect(d.outcome).toBe('exception_applies');
    expect(d.findings).toEqual(expect.arrayContaining(['REG-GRADPLUS', 'FAQ-GRADLIMITS', 'HB-HEALTH', 'HB-AMOUNT', 'REG-LIFETIME', 'COD-JUNE']));
    const text = d.details.join(' ');
    expect(text).toMatch(/Standard legacy limits: \$20,500/);
    expect(text).toMatch(/health professions.*\$224,000/);
    expect(text).toMatch(/does not by itself set the amount/);
    expect(text).toMatch(/award begin date/);
  });
  it('parent exception: qualifies through the student and lifts the $20,000 and $65,000 limits', () => {
    const d = run({ borrower: 'parent_plus_for_dependent', ...yes }).determination!;
    expect(d.findings).toEqual(expect.arrayContaining(['FAQ-PARENTVIA', 'REG-PARENT-ANNUAL', 'REG-PARENT-AGG']));
    expect(d.findings).not.toContain('REG-LIFETIME');
  });
  it('undergraduate exception leaves undergraduate limits unchanged', () => {
    const d = run({ borrower: 'undergraduate_student', ...yes }).determination!;
    expect(d.findings).toEqual(expect.arrayContaining(['FAQ-UG', 'REG-LIFETIME']));
    expect(d.findings).not.toContain('REG-GRADPLUS');
  });
  it('every finding a determination cites applies on its inputs, for every input combination', () => {
    for (const s of allStates()) {
      const p = run(s);
      if (!p.determination) { expect(p.questions_to_ask.length).toBeGreaterThan(0); continue; }
      expect(p.determination.outcome).not.toBe('withheld');
      for (const id of p.determination.findings) expect(p.findings.find((x: any) => x.id === id)?.applicability_status, `${JSON.stringify(s)} ${id}`).toBe('applies');
    }
  });
  it('denied or ended packets never mark a legacy benefit as applying; unresolved packets keep them conditional', () => {
    for (const s of allStates()) {
      const p = run(s);
      const benefits = p.findings.filter((f: any) => BENEFITS.includes(f.id));
      if (p.determination && DENIED.has(p.determination.outcome)) {
        for (const f of benefits) expect(f.applicability_status, `${JSON.stringify(s)} ${f.id}`).not.toBe('applies');
      } else if (!p.determination) {
        for (const f of benefits) expect(f.applicability_status, `${JSON.stringify(s)} ${f.id}`).toBe('conditional');
      }
      if (p.determination && DENIED.has(p.determination.outcome)) {
        for (const part of p.short_answer_parts as any[]) if (part.in_answer) for (const id of part.findings) expect(BENEFITS, `${JSON.stringify(s)} short answer ${id}`).not.toContain(id);
      }
    }
  });
  it('the Parent PLUS cutoff rests on the statute; TXT-1 keeps the cutoff and only the text correction is pending', () => {
    const p = run({});
    const txt = p.conflicts.find((c: any) => c.id === 'TXT-1');
    expect(txt.findings).toEqual(expect.arrayContaining(['STAT-1', 'FAQ-PARENTVIA']));
    expect(txt.resolution).toMatch(/keeps the cutoff/);
    expect(p.findings.find((f: any) => f.id === 'STAT-1').evidence.map((e: any) => e.quote).join(' ')).toMatch(/has received a loan \(or on whose behalf a loan was made\)/);
  });
  it('COD June logic keeps the Grad PLUS award begin date and leaves mixed dates open; later ESED guidance is separate', () => {
    const p = run({});
    expect(p.findings.find((f: any) => f.id === 'COD-JUNE').claim).toMatch(/award begin date/);
    expect(p.unknowns.find((u: any) => u.id === 'U-3').text).toMatch(/different sides of July 1, 2026/);
    expect(p.findings.find((f: any) => f.id === 'COD-ESED').claim).toMatch(/origination record/);
  });
  it('states the academic calendar dimension and leaves clock-hour and nonterm open', () => {
    const p = run({});
    expect(p.findings.find((f: any) => f.id === 'REG-ETC').evidence[0].quote).toMatch(/as of the date of the determination under paragraph \(ii\) of this definition\.$/);
    expect(p.findings.find((f: any) => f.id === 'HB-ETC').claim).toMatch(/credit hours converted into academic years/);
    const u1 = p.unknowns.find((u: any) => u.id === 'U-1').text;
    expect(u1).toMatch(/clock-hour/);
    expect(u1).toMatch(/nonterm/);
  });
  it('quotes carry the conditions their claims state', () => {
    const p = run({});
    const q = (id: string) => p.findings.find((f: any) => f.id === id).evidence.map((e: any) => e.quote).join(' ');
    expect(q('REG-LIFETIME')).toMatch(/as of June 30, 2026; and \(ii\) A Direct Loan was made for such program of study prior to July 1, 2026/);
    expect(q('FAQ-LOA')).toMatch(/^Approved leaves of absence \(LOAs\) do not count as withdrawals/);
    expect(q('REG-ENDS')).toMatch(/\(f\)\(2\)\(ii\)/);
    expect(q('REG-MAJORS')).toMatch(/subparagraph \(f\)/);
  });
  it('every evidence entry has exactly its expected pinpoint', () => {
    const p = run({});
    const got: Record<string, string[]> = {};
    for (const f of p.findings as any[]) got[f.id] = f.evidence.map((e: any) => e.pinpoint);
    expect(got).toEqual(PINS);
  });
  it('conference slides are Secondary and the April logic is marked superseded', () => {
    const p = run({});
    for (const id of ['SEC-TAG', 'SEC-APRIL']) expect(p.findings.find((f: any) => f.id === id)?.label).toBe('Secondary');
    expect(p.conflicts.map((c: any) => c.id)).toEqual(expect.arrayContaining(['TXT-1', 'SUP-1']));
  });
  it('refuses inputs that belong to another topic, in both directions', () => {
    expect(() => FsaTraceInput.parse({ topic: T, award_year: '2026-27' })).toThrow();
    expect(() => FsaTraceInput.parse({ topic: 'fsa.cod-50e-rollout', borrower: 'undergraduate_student' })).toThrow();
  });
});
