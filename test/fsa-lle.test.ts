import { describe, expect, it } from 'vitest';
import { buildPacket } from '../dist/resolver.js';
import { decideFsa } from '../dist/decide.js';
import { FsaTraceInput, BORROWERS, CALENDARS } from '../dist/catalog.js';

const T = 'fsa.loan-limit-exception';
const run = (a: Record<string, unknown>) => buildPacket('fsa_trace', FsaTraceInput.parse({ topic: T, ...a }));
const yes = { enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, left_program: false, time_to_credential_remaining: true };
const BOOL = [true, false, undefined] as const;
const CAL = [...CALENDARS, undefined] as const;
const KEYS = ['enrolled_june_30_2026', 'loan_disbursed_before_july_1_2026', 'left_program', 'time_to_credential_remaining', 'health_professions_program'] as const;
const strip = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const allStates = () => {
  const out: Record<string, unknown>[] = [];
  for (const borrower of BORROWERS) for (const e of BOOL) for (const l of BOOL) for (const left of BOOL) for (const etc of BOOL) for (const h of BOOL) for (const calendar of CAL)
    out.push(strip({ borrower, enrolled_june_30_2026: e, loan_disbursed_before_july_1_2026: l, left_program: left, time_to_credential_remaining: etc, health_professions_program: h, calendar }));
  return out;
};
/**
 * States for the full-packet sweeps: every combination of the five core inputs, plus every
 * health and calendar value where they can change the packet (exception established or ended).
 * The decision-level sweep above covers all states.
 */
const packetStates = () => {
  const out: Record<string, unknown>[] = [];
  for (const borrower of BORROWERS) for (const e of BOOL) for (const l of BOOL) for (const left of BOOL) for (const etc of BOOL)
    out.push(strip({ borrower, enrolled_june_30_2026: e, loan_disbursed_before_july_1_2026: l, left_program: left, time_to_credential_remaining: etc }));
  for (const borrower of BORROWERS) for (const core of [yes, { ...yes, left_program: true }, { ...yes, time_to_credential_remaining: false }]) for (const h of BOOL) for (const calendar of CAL)
    out.push(strip({ borrower, ...core, health_professions_program: h, calendar }));
  return out;
};
/** Every way to fill in the inputs a state leaves out. */
const completions = (s: Record<string, unknown>) => {
  let acc: Record<string, unknown>[] = [s];
  for (const k of KEYS) if (s[k] === undefined) acc = acc.flatMap((x) => [{ ...x, [k]: true }, { ...x, [k]: false }]);
  if (s.calendar === undefined) acc = acc.flatMap((x) => CALENDARS.map((c) => ({ ...x, calendar: c })));
  return acc;
};
/** Findings that state a legacy benefit: they hold only once the exception is established. */
const BENEFITS = ['REG-GRADPLUS', 'REG-PARENT-ANNUAL', 'REG-PARENT-AGG', 'REG-LIFETIME', 'FAQ-GRADLIMITS', 'HB-HEALTH', 'HB-AMOUNT', 'FAQ-PARENTLIMITS', 'FAQ-UG'];
const DENIED = new Set(['new_limits_apply', 'exception_ended']);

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
    "section \"Increased Unsubsidized Annual Loan Limits for Certain Health Professions Students\"",
    "section \"Higher Aggregate Loan Limit for Certain Health Professions Students\""
  ],
  "HB-FOREIGN": [
    "section \"Foreign Schools May Not Award Increased Unsubsidized Loan Amounts\""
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
    "update note of July 31, 2026",
    "section \"New and Revised Fields\", PDF page 1",
    "section \"New and Revised Fields\", PDF page 1"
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

// What each claim asserts, and the words its own evidence must contain for that assertion.
const SUPPORT: [finding: string, claim: RegExp, evidence: RegExp][] = [
  ['COD-CIP', /highest credential/, /highest credential/],
  ['COD-CIP', /reinstate/, /reinstated/],
  ['HB-ETC', /leave of absence/, /approved leave of absence does not count/],
  ['HB-ETC', /round/, /round up to the nearest whole term/],
  ['HB-HEALTH', /\$224,000/, /\$224,000/],
  ['HB-HEALTH', /at least half time/, /enrolled at least half time/],
  ['HB-HEALTH', /accredited/, /accredited by specific accrediting agencies/],
  ['HB-HEALTH', /Tables 3A and 3B/, /Tables 3A and 3B/],
  ['HB-FOREIGN', /Foreign schools/, /Foreign schools .* may not award/],
  ['FAQ-DUAL', /both CIP codes/, /under both CIP Codes until one program is completed/],
  ['FAQ-LOA', /not a withdrawal/, /do not count as withdrawals/],
  ['FAQ-LOA', /180 calendar days/, /180 calendar days/],
  ['COD-ESED', /origination record/, /origination record/],
  ['COD-ESED', /suppress/, /suppress rejecting disbursements/],
  ['COD-JUNE', /award begin date/, /award begin date/],
  ['REG-LIFETIME', /as of June 30, 2026/, /as of June 30, 2026; and \(ii\) A Direct Loan was made/],
  ['STAT-1', /on whose behalf a loan was made/, /on whose behalf a loan was made/],
];

describe('fsa_trace: Direct Loan interim exception (Loan Limit Exception)', () => {
  it('asks who is borrowing first', () => {
    const p = run({});
    expect(p.determination).toBeNull();
    expect(p.questions_to_ask[0]).toMatch(/Who is borrowing/);
  });
  it('asks for both eligibility conditions when neither is known', () => {
    expect(run({ borrower: 'graduate_or_professional_student' }).questions_to_ask).toHaveLength(2);
  });
  it('an early answer never changes when the missing inputs are supplied (every state, every completion)', () => {
    for (const s of allStates()) {
      const d = decideFsa({ topic: T, ...s } as never);
      if (!d.determination) continue;
      for (const c of completions(s)) expect(decideFsa({ topic: T, ...c } as never).determination?.outcome, `${JSON.stringify(s)} -> ${JSON.stringify(c)}`).toBe(d.determination.outcome);
    }
  });
  it('decides new limits as soon as one condition is false', () => {
    for (const borrower of BORROWERS) for (const a of [{ enrolled_june_30_2026: false }, { loan_disbursed_before_july_1_2026: false }]) {
      const p = run({ borrower, ...a });
      expect(p.determination?.outcome).toBe('new_limits_apply');
      expect(p.questions_to_ask).toHaveLength(0);
    }
  });
  it('one exception_ended outcome, with every known reason in the details', () => {
    const base = { borrower: 'parent_plus_for_dependent', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true };
    const left = run({ ...base, left_program: true }).determination!;
    const time = run({ ...base, time_to_credential_remaining: false }).determination!;
    const both = run({ ...base, left_program: true, time_to_credential_remaining: false }).determination!;
    for (const d of [left, time, both]) expect(d.outcome).toBe('exception_ended');
    expect(left.action).toMatch(/left the program/);
    expect(time.action).toMatch(/expected time to credential has run out/);
    expect(both.action).toMatch(/left the program, and the expected time/);
    expect(left.findings).toEqual(expect.arrayContaining(['REG-ENDS', 'COD-WA', 'FAQ-DUAL']));
    expect(time.findings).toEqual(expect.arrayContaining(['REG-ETC', 'FAQ-PARTIAL']));
  });
  it('dual enrollment counts as not leaving only with both CIP codes reported to NSLDS', () => {
    const q = run({ borrower: 'undergraduate_student', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true }).questions_to_ask.join(' ');
    expect(q).toMatch(/dually enrolled.*both CIP codes to NSLDS until one was completed/);
    const d = run({ borrower: 'undergraduate_student', ...yes }).determination!;
    expect(d.details.join(' ')).toMatch(/dually enrolled.*both CIP codes to NSLDS until one was completed/);
    const ended = run({ borrower: 'undergraduate_student', enrolled_june_30_2026: true, loan_disbursed_before_july_1_2026: true, left_program: true }).determination!;
    expect(ended.details.join(' ')).toMatch(/both CIP codes to NSLDS/);
  });
  it('graduate amounts: standard, qualifying health professions, and unknown program', () => {
    const g = (h?: boolean) => run(strip({ borrower: 'graduate_or_professional_student', ...yes, health_professions_program: h }));
    const std = g(false), hp = g(true), unk = g(undefined);
    expect(std.determination!.findings).toContain('FAQ-GRADLIMITS');
    expect(std.determination!.findings).not.toContain('HB-HEALTH');
    expect(std.findings.some((f: any) => f.id === 'HB-HEALTH')).toBe(false);
    expect(hp.determination!.findings).toEqual(expect.arrayContaining(['HB-HEALTH', 'HB-FOREIGN']));
    expect(hp.determination!.findings).not.toContain('FAQ-GRADLIMITS');
    expect(hp.determination!.details.join(' ')).toMatch(/foreign school may not award/);
    expect(unk.determination!.findings).not.toContain('HB-HEALTH');
    expect(unk.determination!.findings).not.toContain('FAQ-GRADLIMITS');
    expect(unk.determination!.background).toEqual(expect.arrayContaining(['FAQ-GRADLIMITS', 'HB-HEALTH']));
    for (const id of ['FAQ-GRADLIMITS', 'HB-HEALTH']) expect(unk.findings.find((f: any) => f.id === id).applicability_status).toBe('conditional');
    for (const p of [std, hp, unk]) expect(p.determination!.details.join(' ')).toMatch(/does not by itself set the amount/);
  });
  it('missing ESED: origination and disbursement consequences are stated separately', () => {
    const det = run({ borrower: 'undergraduate_student', ...yes }).determination!.details;
    const orig = det.find((d: string) => d.startsWith('Origination:'))!;
    const disb = det.find((d: string) => d.startsWith('Disbursement:'))!;
    expect(orig).toMatch(/origination record.*not eligible/);
    expect(orig).not.toMatch(/disbursement/i);
    expect(disb).toMatch(/required on all new 2026-27 disbursements/);
    expect(disb).toMatch(/announced in June 2026.*July 31, 2026 update extended that until later in fall 2026/);
    expect(disb).toMatch(/do not show whether the suppression is still in effect, so do not rely on it/);
    expect(disb).not.toMatch(/is not yet rejecting|COD is not rejecting/);
    expect(run({}).unknowns.find((u: any) => u.id === 'U-5').text).toMatch(/Whether COD still suppresses/);
  });
  it('calendar: credit-hour terms use the Handbook method, clock-hour and nonterm are open, unknown is conditional', () => {
    const c = (calendar?: string) => run(strip({ borrower: 'undergraduate_student', ...yes, calendar }));
    const term = c('credit_hour_terms'), clock = c('clock_hour'), nonterm = c('nonterm'), unk = c(undefined);
    expect(term.determination!.findings).toContain('HB-ETC');
    expect(term.determination!.basis).toBe('verified');
    for (const p of [clock, nonterm]) {
      expect(p.determination!.findings).not.toContain('HB-ETC');
      expect(p.findings.some((f: any) => f.id === 'HB-ETC')).toBe(false);
      expect(p.determination!.basis).toBe('inferred');
      expect(p.determination!.details.join(' ')).toMatch(/Open: .*clock-hour or nonterm/);
    }
    expect(unk.determination!.background).toContain('HB-ETC');
    expect(unk.findings.find((f: any) => f.id === 'HB-ETC').applicability_status).toBe('conditional');
    const unkLine = unk.determination!.detail_evidence.find((d: any) => /credit hours and terms/.test(d.detail));
    expect(unkLine.detail).toMatch(/^If the program uses credit hours and terms/);
    expect(unkLine.detail).not.toMatch(/clock-hour|nonterm|has not said/);
    expect(unkLine.label).toBe('Verified');
    for (const p of [clock, nonterm]) {
      const open = p.determination!.detail_evidence.find((d: any) => d.detail.startsWith('Open:'));
      expect(open.label).toBe('Inferred');
      expect(open.detail).toMatch(/these sources do not establish the method for a clock-hour or nonterm program/);
    }
    expect(term.determination!.detail_evidence.some((d: any) => d.detail.startsWith('Open:'))).toBe(false);
  });
  it('parent exception: qualifies through the student and lifts the $20,000 and $65,000 limits', () => {
    const d = run({ borrower: 'parent_plus_for_dependent', ...yes }).determination!;
    expect(d.findings).toEqual(expect.arrayContaining(['FAQ-PARENTVIA', 'REG-PARENT-ANNUAL', 'REG-PARENT-AGG']));
    expect(d.findings).not.toContain('REG-LIFETIME');
  });
  it('every cited finding applies and every background finding is conditional, for every input state', () => {
    for (const s of packetStates()) {
      const p = run(s);
      if (!p.determination) { expect(p.questions_to_ask.length).toBeGreaterThan(0); continue; }
      expect(p.determination.outcome).not.toBe('withheld');
      for (const id of p.determination.findings) expect(p.findings.find((x: any) => x.id === id)?.applicability_status, `${JSON.stringify(s)} ${id}`).toBe('applies');
      for (const id of p.determination.background ?? []) expect(p.findings.find((x: any) => x.id === id)?.applicability_status, `${JSON.stringify(s)} bg ${id}`).toBe('conditional');
      for (const d of p.determination.detail_evidence) for (const sp of d.spans) expect(sp.verified, `${JSON.stringify(s)} ${d.detail.slice(0, 40)}`).toBe(true);
    }
  }, 180000);
  it('denied or ended packets never mark a legacy benefit as applying; unresolved packets keep them conditional', () => {
    for (const s of packetStates()) {
      const p = run(s);
      const benefits = p.findings.filter((f: any) => BENEFITS.includes(f.id));
      if (p.determination && DENIED.has(p.determination.outcome)) {
        for (const f of benefits) expect(f.applicability_status, `${JSON.stringify(s)} ${f.id}`).not.toBe('applies');
        for (const part of p.short_answer_parts as any[]) if (part.in_answer) for (const id of part.findings) expect(BENEFITS, `${JSON.stringify(s)} short answer ${id}`).not.toContain(id);
      } else if (!p.determination) {
        for (const f of benefits) expect(f.applicability_status, `${JSON.stringify(s)} ${f.id}`).toBe('conditional');
      }
    }
  }, 180000);
  it('the Parent PLUS cutoff rests on the statute; TXT-1 keeps the cutoff and only the text correction is pending', () => {
    const p = run({});
    const txt = p.conflicts.find((c: any) => c.id === 'TXT-1');
    expect(txt.findings).toEqual(expect.arrayContaining(['STAT-1', 'FAQ-PARENTVIA']));
    expect(txt.resolution).toMatch(/keeps the cutoff/);
  });
  it('COD June logic keeps the Grad PLUS award begin date and leaves mixed dates open', () => {
    const p = run({});
    expect(p.findings.find((f: any) => f.id === 'COD-JUNE').claim).toMatch(/award begin date/);
    expect(p.unknowns.find((u: any) => u.id === 'U-3').text).toMatch(/different sides of July 1, 2026/);
  });
  it('states the academic calendar dimension and leaves clock-hour and nonterm open', () => {
    const p = run({});
    expect(p.findings.find((f: any) => f.id === 'REG-ETC').evidence[0].quote).toMatch(/as of the date of the determination under paragraph \(ii\) of this definition\.$/);
    const u1 = p.unknowns.find((u: any) => u.id === 'U-1').text;
    expect(u1).toMatch(/clock-hour/);
    expect(u1).toMatch(/nonterm/);
  });
  it('each claim is supported by its own quotes, not by a neighboring finding', () => {
    const p = run({});
    for (const [id, claim, ev] of SUPPORT) {
      const f = p.findings.find((x: any) => x.id === id);
      expect(f.claim, `${id} claim`).toMatch(claim);
      expect(f.evidence.map((e: any) => e.quote).join(' '), `${id} evidence for ${claim}`).toMatch(ev);
    }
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
  it('every public surface states the qualification and reporting conditions', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { ROOT } = await import('./helpers.js');
    const { TOOL_DEFS } = await import('../dist/catalog.js');
    const props = (TOOL_DEFS as any).find((d: any) => d.name === 'fsa_trace').inputSchema.properties;
    const contract = readFileSync(join(ROOT, 'docs/CONNECTION-CONTRACT.md'), 'utf8');
    const row = (k: string) => contract.split('\n').find((l) => l.startsWith(`| \`${k}\` |`))!;
    const scope = run({}).scope.inputs as Record<string, string>;
    for (const surface of [props.left_program.description, row('left_program'), scope.left_program]) expect(surface).toMatch(/both CIP codes to NSLDS until one was completed/);
    for (const surface of [props.health_professions_program.description, row('health_professions_program'), scope.health_professions_program]) {
      expect(surface).toMatch(/at least half time/);
      expect(surface).toMatch(/Tables 3A and 3B/);
      expect(surface).toMatch(/accredited by the agency named there/);
      expect(surface).toMatch(/foreign schools may not/);
    }
  });
  it('refuses inputs that belong to another topic, in both directions', () => {
    expect(() => FsaTraceInput.parse({ topic: T, award_year: '2026-27' })).toThrow();
    expect(() => FsaTraceInput.parse({ topic: 'fsa.cod-50e-rollout', borrower: 'undergraduate_student' })).toThrow();
    expect(() => FsaTraceInput.parse({ topic: 'fsa.cod-50e-rollout', calendar: 'nonterm' })).toThrow();
  });
});
