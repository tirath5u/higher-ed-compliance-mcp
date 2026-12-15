import { z } from 'zod';

// Typed public inputs only. Every field is an enum or boolean, so a file path,
// URL, free text or extra field cannot pass validation.

export const FSA_TOPICS = ['fsa.cod-50e-rollout', 'fsa.loan-limit-exception'] as const;
export const IRS_TOPICS = ['irs.iris-a2a-correction-vs-replacement'] as const;

export const AWARD_YEARS = ['2027-28', '2026-27', 'prior'] as const;
export const DOCUMENT_KINDS = [
  'outbound_document',
  'solicited_response',
  'unsolicited_response',
  'web_activity_response',
  'school_report',
] as const;

export const BORROWERS = ['graduate_or_professional_student', 'parent_plus_for_dependent', 'undergraduate_student'] as const;
export const CALENDARS = ['credit_hour_terms', 'clock_hour', 'nonterm'] as const;

/** Which optional inputs each FSA topic accepts. Any other input is refused. */
export const FSA_TOPIC_INPUTS: Record<(typeof FSA_TOPICS)[number], readonly string[]> = {
  'fsa.cod-50e-rollout': ['award_year', 'document_kind'],
  'fsa.loan-limit-exception': ['borrower', 'enrolled_june_30_2026', 'loan_disbursed_before_july_1_2026', 'left_program', 'time_to_credential_remaining', 'health_professions_program', 'calendar'],
};

export const ACK_STATUSES = ['Accepted', 'Accepted with Errors', 'Partially Accepted', 'Rejected'] as const;
export const TRANSMISSION_TYPES = ['O', 'R', 'C'] as const;
export const REJECTION_STAGES = ['pre_receipt', 'xml_schema_validation', 'business_rule'] as const;
export const INTAKES = ['IRIS', 'FIRE', 'Third Party'] as const;
export const RECORD_ISSUES = [
  'none',
  'incorrect_name_or_tin',
  'incorrect_amounts',
  'incorrect_code_or_indicator',
  'should_not_have_been_filed',
  'wrong_form_type',
] as const;
export const REPLACEMENT_SCOPES = ['whole_transmission', 'submissions'] as const;
export const REJECTED_CONTENTS = ['form_8809_only', 'information_returns_only', 'mixed'] as const;

export const FsaTraceInput = z
  .object({
    topic: z.enum(FSA_TOPICS),
    award_year: z.enum(AWARD_YEARS).optional(),
    document_kind: z.enum(DOCUMENT_KINDS).optional(),
    borrower: z.enum(BORROWERS).optional(),
    enrolled_june_30_2026: z.boolean().optional(),
    loan_disbursed_before_july_1_2026: z.boolean().optional(),
    left_program: z.boolean().optional(),
    time_to_credential_remaining: z.boolean().optional(),
    health_professions_program: z.boolean().optional(),
    calendar: z.enum(CALENDARS).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const allowed = FSA_TOPIC_INPUTS[v.topic];
    for (const [k, val] of Object.entries(v)) {
      if (k === 'topic' || val === undefined || allowed.includes(k)) continue;
      ctx.addIssue({ code: 'custom', path: [k], message: `${k} is not an input of topic ${v.topic}` });
    }
  });
export type FsaTraceInput = z.infer<typeof FsaTraceInput>;

export const IrsTraceInput = z
  .object({
    topic: z.enum(IRS_TOPICS),
    ack_status: z.enum(ACK_STATUSES).optional(),
    transmission_type: z.enum(TRANSMISSION_TYPES).optional(),
    rejection_stage: z.enum(REJECTION_STAGES).optional(),
    original_intake: z.enum(INTAKES).optional(),
    record_issue: z.enum(RECORD_ISSUES).optional(),
    replacement_scope: z.enum(REPLACEMENT_SCOPES).optional(),
    rejected_content: z.enum(REJECTED_CONTENTS).optional(),
    replacement_already_rejected: z.boolean().optional(),
    prior_correction_accepted: z.boolean().optional(),
    /** Deprecated alias for record_issue: "wrong_form_type". */
    wrong_form_type: z.boolean().optional(),
    /** Deprecated alias for rejected_content: "form_8809_only". */
    form_8809_only: z.boolean().optional(),
  })
  .strict();
export type IrsTraceInput = z.infer<typeof IrsTraceInput>;

const enumProp = (values: readonly string[], description: string) => ({ type: 'string', enum: [...values], description });
const boolProp = (description: string) => ({ type: 'boolean', description });

export const TOOL_DEFS = [
  {
    name: 'fsa_trace',
    title: 'Trace an FSA or COD question to its sources',
    description:
      'Returns a public evidence packet for a cataloged federal student aid topic: findings split into schema syntax, operational rules and legal authority, each with exact source revision, pinpoint, quote, hash, applicability and effective date, plus the authority chain, ripple edges, conflicts and unknowns. Topic fsa.cod-50e-rollout covers the COD Common Record schema 5.0e rollout and which schema version each document or response uses (inputs award_year, document_kind). Topic fsa.loan-limit-exception decides whether the Direct Loan interim exception to the July 1, 2026 loan limits (COD Loan Limit Exception) applies and what it keeps, from 34 CFR 685, the May 2026 final rule, the ED Loan Limits FAQ and COD and NSLDS guidance (inputs borrower, enrolled_june_30_2026, loan_disbursed_before_july_1_2026, left_program, time_to_credential_remaining, health_professions_program, calendar). Each topic accepts only its own inputs. Accepts only the listed enum values. Use synthetic or general facts only: never send student or school identifiers.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['topic'],
      properties: {
        topic: enumProp(FSA_TOPICS, 'Cataloged FSA topic ID.'),
        award_year: enumProp(AWARD_YEARS, 'Award year of the document or response. "prior" means 2025-26 or earlier.'),
        document_kind: enumProp(DOCUMENT_KINDS, 'Which kind of COD exchange the question is about.'),
        borrower: enumProp(BORROWERS, 'fsa.loan-limit-exception: who is borrowing. Parent PLUS means a parent borrowing for a dependent undergraduate.'),
        enrolled_june_30_2026: boolProp('fsa.loan-limit-exception: true if the student was enrolled in the program of study at the institution as of June 30, 2026.'),
        loan_disbursed_before_july_1_2026: boolProp('fsa.loan-limit-exception: true if a Direct Loan for that program was disbursed before July 1, 2026, to the student or, for Parent PLUS, to the parent or the student. A canceled loan does not count.'),
        left_program: boolProp('fsa.loan-limit-exception: true if, after the exception was established, the student withdrew or otherwise stopped being enrolled in that program. Not leaving: an approved leave of absence (back in the same program within 180 days), a same-program teach-out after a school closure, finishing one of two dually enrolled programs while staying in the other when the school reported both CIP codes to NSLDS until one was completed, or a change of major within the same degree or certificate.'),
        time_to_credential_remaining: boolProp('fsa.loan-limit-exception: true if time remains on the expected time to credential (lesser of three academic years or the time left in the program).'),
        health_professions_program: boolProp('fsa.loan-limit-exception, graduate or professional students: set true only after confirming the student is enrolled at least half time in a health professions program listed in FSA Handbook Volume 8, Chapter 4, Tables 3A and 3B, accredited by the agency named there, at a school that may award the increased amounts (foreign schools may not). Set false when the program does not qualify. Leave it out if any condition is unconfirmed: the answer then gives both sets of limits as conditional.'),
        calendar: enumProp(CALENDARS, 'fsa.loan-limit-exception: how the program measures progress. ED states its method for measuring the part completed in credit hours and terms; the sources in this topic do not establish the method for clock-hour or nonterm programs.'),
      },
    },
    parse: (a: unknown) => FsaTraceInput.parse(a),
  },
  {
    name: 'irs_trace',
    title: 'Trace an IRS information-return filing question to its sources',
    description:
      'Returns a public evidence packet for a cataloged IRS topic. Topic irs.iris-a2a-correction-vs-replacement decides between an IRIS A2A correction (C), replacement (R) or resend, with the identifiers to use and the 60-day rule, from Pub 5718 Rev. 11-2026 and 26 CFR 301.6011-2. Findings are split into schema syntax, operational rules and legal authority with exact pinpoints. Accepts only the listed enum and boolean values. Never send taxpayer data.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['topic'],
      properties: {
        topic: enumProp(IRS_TOPICS, 'Cataloged IRS topic ID.'),
        ack_status: enumProp(ACK_STATUSES, 'IRIS acknowledgement status of the transmission in question.'),
        transmission_type: enumProp(TRANSMISSION_TYPES, 'TransmissionTypeCd of that transmission: O original, R replacement, C correction.'),
        rejection_stage: enumProp(REJECTION_STAGES, 'For a rejection: before a ReceiptId, XML schema validation, or business rules after receipt.'),
        original_intake: enumProp(INTAKES, 'System through which the original return was accepted. "Third Party" means filed through a third party whose UniqueRecordId is not available; a third-party return that has an IRIS UniqueRecordId is "IRIS".'),
        record_issue: enumProp(RECORD_ISSUES, 'For an accepted record: what, if anything, is wrong with that specific record. "none" means no correction is needed.'),
        replacement_scope: enumProp(REPLACEMENT_SCOPES, 'For a replacement (R) transmission: did it replace a whole rejected transmission, or rejected submissions from a Partially Accepted original?'),
        rejected_content: enumProp(REJECTED_CONTENTS, 'What the rejected submission groups contained: only Form 8809 extension requests, only information returns, or both.'),
        replacement_already_rejected: boolProp('True if an earlier replacement for this data was itself rejected (replace the earliest rejected item in the chain).'),
        prior_correction_accepted: boolProp('For a correction: true if IRIS already accepted an earlier correction of this record, false if this is its first correction.'),
        wrong_form_type: boolProp('Deprecated: same as record_issue "wrong_form_type".'),
        form_8809_only: boolProp('Deprecated: same as rejected_content "form_8809_only".'),
      },
    },
    parse: (a: unknown) => IrsTraceInput.parse(a),
  },
] as const;

export const TOOL_NAMES = TOOL_DEFS.map((t) => t.name);
