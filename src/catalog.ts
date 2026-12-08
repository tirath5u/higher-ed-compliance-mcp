import { z } from 'zod';

// Typed public inputs only. Every field is an enum or boolean, so a file path,
// URL, free text or extra field cannot pass validation.

export const FSA_TOPICS = ['fsa.cod-50e-rollout'] as const;
export const IRS_TOPICS = ['irs.iris-a2a-correction-vs-replacement'] as const;

export const AWARD_YEARS = ['2027-28', '2026-27', 'prior'] as const;
export const DOCUMENT_KINDS = [
  'outbound_document',
  'solicited_response',
  'unsolicited_response',
  'web_activity_response',
  'school_report',
] as const;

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
  })
  .strict();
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
      'Returns a public evidence packet for a cataloged federal student aid topic: findings split into schema syntax, operational rules and legal authority, each with exact source revision, pinpoint, quote, hash, applicability and effective date, plus the authority chain, ripple edges, conflicts and unknowns. Topic fsa.cod-50e-rollout covers the COD Common Record schema 5.0e rollout and which schema version each document or response uses. Accepts only the listed enum values. Use synthetic or general facts only: never send student or school identifiers.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['topic'],
      properties: {
        topic: enumProp(FSA_TOPICS, 'Cataloged FSA topic ID.'),
        award_year: enumProp(AWARD_YEARS, 'Award year of the document or response. "prior" means 2025-26 or earlier.'),
        document_kind: enumProp(DOCUMENT_KINDS, 'Which kind of COD exchange the question is about.'),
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
