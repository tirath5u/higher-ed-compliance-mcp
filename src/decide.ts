import type { FsaTraceInput, IrsTraceInput } from './catalog.js';

/** A source span: a finding ID and a fragment of one of its quotes. */
export type Cite = readonly [finding: string, quoteFragment: string];

/** One instruction line and the exact source spans behind it. */
export interface Line {
  text: string;
  cites: Cite[];
  /** True when the line extends a published rule to a case the source does not state. */
  inferred?: boolean;
}

export interface Determination {
  /** What to do, in one sentence. */
  action: string;
  /** Machine-readable outcome. */
  outcome: string;
  /** Exact values and identifiers to use. */
  details: string[];
  /** Finding IDs that support every part of this determination. */
  findings: string[];
  /** Finding IDs a line cites only as conditional background: not support, and not applicable on these inputs. */
  background?: string[];
  /** verified: every line is stated by the cited sources. inferred: at least one line extends them. */
  basis: 'verified' | 'inferred' | 'unresolved';
  /** Parallel to details: the source spans for each line. */
  lines: Line[];
}

export interface Decision {
  determination: Determination | null;
  questions: string[];
  /** Normalized inputs for applicability: given values and values ruled out. */
  context?: { values: Record<string, string>; excluded: Record<string, string[]> };
}

const L = (text: string, ...cites: Cite[]): Line => ({ text, cites });
const I = (text: string, ...cites: Cite[]): Line => ({ text, cites, inferred: true });

/** Resolves deprecated aliases so applicability sees what the decision logic sees. */
export function irsContext(i: IrsTraceInput): NonNullable<Decision['context']> {
  const values: Record<string, string> = {};
  const excluded: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(i)) if (v !== undefined && k !== 'topic' && typeof v === 'string') values[k] = v;
  for (const k of ['replacement_already_rejected', 'prior_correction_accepted'] as const) if (i[k] !== undefined) values[k] = String(i[k]);
  if (i.wrong_form_type === true && !i.record_issue) values.record_issue = 'wrong_form_type';
  if (i.wrong_form_type === false) excluded.record_issue = ['wrong_form_type'];
  if (i.form_8809_only === true && !i.rejected_content) values.rejected_content = 'form_8809_only';
  if (i.form_8809_only === false) excluded.rejected_content = ['form_8809_only'];
  return { values, excluded };
}

export function decideFsa(i: FsaTraceInput): Decision {
  return i.topic === 'fsa.loan-limit-exception' ? decideLle(i) : decide50e(i);
}

function decideLle(i: FsaTraceInput): Decision {
  if (!i.borrower) return { determination: null, questions: ['Who is borrowing: a graduate or professional student, a parent borrowing PLUS for a dependent undergraduate, or an undergraduate student?'] };

  const conditions = L('The exception needs both, as of June 30, 2026: enrollment in the program of study, and a Direct Loan for that program received by the student (or, for Parent PLUS, made to the parent or the student)', ['STAT-1', 'with respect to an individual who, as of June 30, 2026'], ['FAQ-COND', 'as of June 30, 2026, and received (was disbursed) a Direct Loan']);
  const canceled = L('A loan canceled by the school or the student does not count; a loan disbursed before July 1, 2026 and later repaid does', ['FAQ-MADE', 'A Direct Loan that was canceled by either the institution or the student'], ['FR-MADE', 'but repaid.']);
  const ends = L('Withdrawing or otherwise leaving the program ends the exception and the new limits apply', ['REG-ENDS', 'or otherwise ceases to be enrolled in the program of study']);
  const notLeaving = L('Not leaving the program: an approved leave of absence with return to the same program within 180 days; a same-program teach-out after a school closure; finishing one of two dually enrolled programs while staying in the other, when the school reported both CIP codes to NSLDS until one was completed; or a change of major within the same degree or certificate', ['FAQ-LOA', 'do not count as withdrawals'], ['FAQ-LOA', 'within 180 calendar days'], ['FAQ-TEACHOUT', 'enrolls at a teach-out institution in the same program'], ['FAQ-DUAL', 'reported to NSLDS under both CIP Codes until one program is completed'], ['REG-MAJORS', 'changes majors within the same degree or certificate']);
  const nslds = L('NSLDS applies the new aggregate limits when the exception period ends', ['NSLDS-1', 'the new aggregate loan limits will apply when the exception period ends.']);
  const cod = L('COD determines the exception and returns the Loan Limit Exception status; a school that believes it is wrong contacts COD, since it cannot override it by data exchange', ['COD-FLAG', 'will determine if the student is eligible for the interim exception'], ['FAQ-OVERRIDE', 'Schools do not have the ability to override']);
  const esed = L('Origination: on a 2026-27 origination record, a missing Enrollment Status Effective Date means COD treats the student as not eligible for the exception', ['COD-ESED', 'with a 2026-27 origination record, the COD System will determine that the student is not eligible']);
  const esedDisb = L('Disbursement: the date is required on all new 2026-27 disbursements. ED announced in June 2026 that COD would initially suppress rejecting disbursements without it, and its July 31, 2026 update extended that until later in fall 2026, with no exact end date; these sources do not show whether the suppression is still in effect, so do not rely on it', ['COD-ESED', 'required for all new disbursements'], ['COD-ESED', 'initially suppress rejecting disbursements'], ['COD-ESED', 'until later in fall 2026']);
  const cip = L('For a dually enrolled student, COD matches only the first CIP code on later loans: report the highest credential in CIP 1, or the school may have to ask COD to reinstate the exception', ['COD-CIP', 'highest credential in the "CIP 1" field'], ['COD-CIP', 'reinstated after originating the new loan']);
  const codIds = ['COD-FLAG', 'FAQ-OVERRIDE'];

  if (i.enrolled_june_30_2026 === false || i.loan_disbursed_before_july_1_2026 === false) {
    const missing = i.enrolled_june_30_2026 === false ? 'the student was not enrolled in the program as of June 30, 2026' : 'no Direct Loan for the program was disbursed before July 1, 2026';
    const parent = i.borrower === 'parent_plus_for_dependent' ? [L('For Parent PLUS, a Direct Loan to either the parent or the student for that program counts', ['FAQ-PARENTVIA', 'the student received a Direct Loan prior to July 1, 2026'])] : [];
    return det(`The interim exception does not apply because ${missing}. The new loan limits apply.`, 'new_limits_apply', [conditions, ...parent, canceled, cod], ['STAT-1', 'FAQ-COND', ...(parent.length ? ['FAQ-PARENTVIA'] : []), 'FAQ-MADE', 'FR-MADE', ...codIds]);
  }
  const q: string[] = [];
  if (i.enrolled_june_30_2026 === undefined) q.push('Was the student enrolled in this program of study at this institution as of June 30, 2026?');
  if (i.loan_disbursed_before_july_1_2026 === undefined) q.push('Was a Direct Loan for this program disbursed before July 1, 2026 (to the student, or for Parent PLUS to the parent or the student), and not canceled?');
  if (q.length) return { determination: null, questions: q };

  const etc = L('The exception lasts for the expected time to credential: the lesser of three academic years or the program length minus the part completed', ['REG-ETC', 'Three academic years, as defined in 34 CFR 668.3']);
  // ED's measurement method is stated for credit hours and terms only.
  let measure: Line;
  const measureIds: string[] = [];
  const measureBg: string[] = [];
  if (i.calendar === 'credit_hour_terms') {
    measure = L('ED measures the part completed before July 1, 2026, in credit hours converted into academic years, and rounds a fraction of a term up to a whole term', ['HB-ETC', 'measured in credit hours converted into academic years.'], ['HB-ETC', 'round up to the nearest whole term.']);
    measureIds.push('HB-ETC');
  } else if (i.calendar === undefined) {
    measure = L('If the program uses credit hours and terms, ED measures the part completed before July 1, 2026, in credit hours converted into academic years and rounds a fraction of a term up to a whole term', ['HB-ETC', 'measured in credit hours converted into academic years.'], ['HB-ETC', 'round up to the nearest whole term.']);
    measureBg.push('HB-ETC');
  } else {
    measure = I('Open: the measurement method in these sources is stated in credit hours and terms, and these sources do not establish the method for a clock-hour or nonterm program. ED says academic years are used whatever the term length', ['FAQ-CAL', 'regardless of term length']);
    measureIds.push('FAQ-CAL');
  }

  // The exception has ended once either fact establishes it; the outcome does not depend on which.
  if (i.left_program === true || i.time_to_credential_remaining === false) {
    const reasons: string[] = [];
    const lines: Line[] = [];
    const ids: string[] = [];
    if (i.left_program === true) {
      reasons.push('the student left the program');
      lines.push(ends, L('COD ends the exception when a school reports enrollment status W (withdrawn) or A (leave of absence over 180 days)', ['COD-WA', 'is no longer eligible for the exception']), notLeaving);
      ids.push('REG-ENDS', 'COD-WA', 'FAQ-LOA', 'FAQ-TEACHOUT', 'FAQ-DUAL', 'REG-MAJORS');
    }
    if (i.time_to_credential_remaining === false) {
      reasons.push('the expected time to credential has run out');
      lines.push(etc, L('It ends when that time runs out, even partway through an award year', ['FAQ-PARTIAL', 'after that 0.5 academic year.']));
      ids.push('REG-ETC', 'FAQ-PARTIAL');
    }
    return det(`The exception has ended: ${reasons.join(', and ')}. The new loan limits apply.`, 'exception_ended', [...lines, nslds, cod], [...ids, 'NSLDS-1', ...codIds]);
  }

  const more: string[] = [];
  if (i.left_program === undefined) more.push('Since June 30, 2026, has the student withdrawn or otherwise stopped being enrolled in the program? Not leaving: an approved leave of absence (back in the same program within 180 days), a same-program teach-out after a school closure, finishing one of two dually enrolled programs while staying in the other when the school reported both CIP codes to NSLDS until one was completed, or a change of major within the same degree or certificate.');
  if (i.time_to_credential_remaining === undefined) more.push('Is there time left on the expected time to credential: the lesser of three academic years or the program length minus the part completed before July 1, 2026? ED measures the part completed in credit hours converted to academic years for programs with terms; these sources do not establish the method for clock-hour or nonterm programs.');
  if (more.length) return { determination: null, questions: more };

  const common = [conditions, etc, measure, L('The borrower cannot opt out of the exception, but may always borrow less', ['FAQ-OPTOUT', 'is not permitted to opt out'], ['FAQ-OPTOUT', 'may always request to borrow less']), ends, notLeaving, cod, esed, esedDisb];
  const commonIds = ['STAT-1', 'FAQ-COND', 'REG-ETC', ...measureIds, 'FAQ-OPTOUT', 'REG-ENDS', 'FAQ-LOA', 'FAQ-TEACHOUT', 'FAQ-DUAL', 'REG-MAJORS', ...codIds, 'COD-ESED'];
  switch (i.borrower) {
    case 'graduate_or_professional_student': {
      const amounts: Line[] = [];
      const ids: string[] = [];
      const bg: string[] = [];
      const standard = ['FAQ-GRADLIMITS', 'the annual Unsubsidized Loan limit is $20,500'] as const;
      const standardAgg = ['FAQ-GRADLIMITS', 'Their aggregate Unsubsidized and Subsidized Loan limit is $138,500'] as const;
      const higher = ['HB-HEALTH', 'retain access to the higher Unsubsidized Loan limits'] as const;
      const higherAgg = ['HB-HEALTH', 'is $224,000.'] as const;
      const foreign = ['HB-FOREIGN', 'Foreign schools that participate in the Direct Loan Program may not award'] as const;
      if (i.health_professions_program === false) {
        amounts.push(L('Standard legacy limits: $20,500 a year in Unsubsidized Loans, Grad PLUS up to the cost of attendance minus other financial assistance, and a $138,500 Subsidized and Unsubsidized aggregate including undergraduate loans', standard, standardAgg));
        ids.push('FAQ-GRADLIMITS');
      } else if (i.health_professions_program === true) {
        amounts.push(L('Qualifying health professions program: the student keeps the higher Unsubsidized limits, with a $224,000 combined Subsidized and Unsubsidized aggregate', higher, higherAgg), L('A foreign school may not award the increased amounts, even to a student with the exception', foreign));
        ids.push('HB-HEALTH', 'HB-FOREIGN');
      } else {
        amounts.push(L('The amounts depend on the program, which is not known here: the standard legacy limits are $20,500 a year in Unsubsidized Loans and a $138,500 Subsidized and Unsubsidized aggregate; a qualifying health professions program keeps higher Unsubsidized limits with a $224,000 combined aggregate, which a foreign school may not award', standard, standardAgg, higher, higherAgg, foreign));
        ids.push('HB-FOREIGN');
        bg.push('FAQ-GRADLIMITS', 'HB-HEALTH');
      }
      return det('The interim exception applies: the student keeps the pre-July 1, 2026 graduate limits, including Grad PLUS.', 'exception_applies', [
        L('Grad PLUS stays available during the expected time to credential', ['REG-GRADPLUS', 'shall not be applicable to student borrowers']),
        L('Any Direct Loan for the program counts; a prior Grad PLUS Loan is not required', ['FAQ-ANYLOAN', 'It is not a requirement for the borrower to have borrowed a Grad PLUS Loan.']),
        ...amounts,
        L('The exception does not by itself set the amount the student may borrow; every other Direct Loan eligibility requirement still applies', ['HB-AMOUNT', 'does not, by itself, establish the amount the student may borrow.']),
        L('The $257,500 lifetime maximum does not apply during the exception', ['REG-LIFETIME', 'shall not be applicable to student borrowers']),
        L('COD checks the earliest disbursement date and, for Grad PLUS, the award begin date against July 1, 2026', ['COD-JUNE', 'earliest disbursement date and award begin date for Direct PLUS Loans for graduate or professional students']),
        cip,
        ...common,
      ], ['REG-GRADPLUS', 'FAQ-ANYLOAN', ...ids, 'HB-AMOUNT', 'REG-LIFETIME', 'COD-JUNE', 'COD-CIP', ...commonIds], [...bg, ...measureBg]);
    }
    case 'parent_plus_for_dependent':
      return det('The interim exception applies: the parent keeps Parent PLUS up to the cost of attendance minus other aid, without the new $20,000 annual and $65,000 aggregate limits.', 'exception_applies', [
        L('The parent qualifies through the dependent student: a Direct Loan to the student for the program is enough, even with no prior Parent PLUS Loan', ['FAQ-PARENTVIA', 'the parent would be eligible for the interim exception']),
        L('The $20,000 annual Parent PLUS limit does not apply during the student\'s expected time to credential', ['REG-PARENT-ANNUAL', 'shall not be applicable to parent borrowers, who borrow a loan on behalf of a dependent student']),
        L('The $65,000 aggregate Parent PLUS limit does not apply during the student\'s expected time to credential', ['REG-PARENT-AGG', 'shall not be applicable to parent borrowers during the period']),
        L('Parent PLUS stays up to the cost of attendance minus other financial assistance', ['FAQ-PARENTLIMITS', 'Parent PLUS Loan borrowing remains up to the cost of attendance']),
        ...common,
      ], ['FAQ-PARENTVIA', 'REG-PARENT-ANNUAL', 'REG-PARENT-AGG', 'FAQ-PARENTLIMITS', ...commonIds], measureBg);
    case 'undergraduate_student':
      return det('The interim exception applies: undergraduate borrowing is unaffected, and the $257,500 lifetime maximum does not apply during the exception.', 'exception_applies', [
        L('Undergraduate annual and aggregate borrowing is unaffected', ['FAQ-UG', 'Undergraduate borrowing is unaffected.']),
        L('The $257,500 lifetime maximum does not apply during the exception', ['REG-LIFETIME', 'shall not be applicable to student borrowers']),
        ...common,
      ], ['FAQ-UG', 'REG-LIFETIME', ...commonIds], measureBg);
  }
}

function decide50e(i: FsaTraceInput): Decision {
  const q: string[] = [];
  if (!i.document_kind) {
    q.push('Which exchange is this: a school-sent document, a solicited response, an unsolicited response, a COD Web Activity response, or a school report?');
    return { determination: null, questions: q };
  }
  const needsYear = i.document_kind === 'outbound_document' || i.document_kind === 'solicited_response';
  if (needsYear && !i.award_year) {
    q.push('Which award year is the document for: 2027-28, 2026-27, or prior?');
    return { determination: null, questions: q };
  }
  const after = 'After the spring 2027 COD System implementation';
  const ns = L('Namespace http://www.ed.gov/FSA/COD/2026/v5.0e', ['XSD-1', 'targetNamespace="http://www.ed.gov/FSA/COD/2026/v5.0e"']);
  const edit210 = L('A batch that fails XML validation gets Reject Edit 210 at the document level, and COD processes none of its student, award or disbursement information', ['ROLL-10', 'COD Reject Edit 210']);
  switch (i.document_kind) {
    case 'outbound_document':
      return i.award_year === '2027-28'
        ? det(`${after}, send it in schema 5.0e.`, 'schema_5.0e_required', [L('Use schema 5.0e for every 2027-28 Common Record document', ['ROLL-2', 'Schools must send all 2027-28 Common Record documents']), ns, edit210], ['ROLL-2', 'XSD-1', 'ROLL-10'])
        : det(`${after}, either 5.0e or an older schema version is allowed.`, 'schema_5.0e_or_older', [L('5.0e or an older schema version is allowed for 2026-27 and prior-year documents', ['ROLL-7', 'either COD Common Record XML Schema Version 5.0e or older schema versions']), L('COD fully validates every Common Record batch against the published COD Common Record XML Schema', ['ROLL-10', 'fully validate all Common Record batches against the published']), edit210], ['ROLL-7', 'ROLL-10']);
    case 'solicited_response':
      return i.award_year === '2027-28'
        ? det(`${after}, COD sends the response in schema 5.0e.`, 'response_in_5.0e', [L('Every 2027-28 Common Record response is in schema 5.0e', ['ROLL-3', 'all 2027-28 Common Record responses']), ns], ['ROLL-3', 'XSD-1'])
        : det(`${after}, COD answers in the same schema version the school's document used.`, 'response_echoes_incoming_version', [L('The response uses the schema version of the incoming document', ['ROLL-8', 'same schema version used by the incoming document'])], ['ROLL-8']);
    case 'unsolicited_response':
      return det(
        `${after}, COD sends unsolicited system-generated responses in schema 5.0e for every award year, including 2026-27 and prior years.`,
        'response_in_5.0e_all_years',
        [
          L('Unsolicited system-generated responses for every award year are in schema 5.0e', ['ROLL-4', 'unsolicited system-generated responses for all award years']),
          ns,
          I('Inferred importer guidance: a school importing 2026-27 or prior-year unsolicited responses must accept the 5.0e namespace', ['ROLL-4', 'unsolicited system-generated responses for all award years'], ['XSD-1', 'targetNamespace="http://www.ed.gov/FSA/COD/2026/v5.0e"']),
          L('The list of unsolicited responses is in COD Technical Reference Volume 2, Section 2', ['ROLL-4', 'Volume 2, Section 2']),
        ],
        ['ROLL-4', 'XSD-1'],
      );
    case 'web_activity_response':
      return det(
        `${after}, COD sends Web Activity responses in schema 5.0e for every award year.`,
        'response_in_5.0e_all_years',
        [
          L('COD Web Activity responses for every award year are in schema 5.0e', ['ROLL-5', 'COD Web Activity responses for all award years']),
          ns,
          L('A school that cannot import them can submit new or updated records through batch processing instead', ['ROLL-6', 'Submit new records or update existing ones']),
          L('Or it can change the Web Activity Response Option from Y to N for each program and award year on the School Options Information screen', ['ROLL-6', 'Web Activity Response Option'], ['ROLL-6', 'School Options Information" screen'], ['ROLL-6', 'from "Y" to "N."']),
        ],
        ['ROLL-5', 'ROLL-6', 'XSD-1'],
      );
    case 'school_report':
      return det('School reports and data requests stay in non-XML formats.', 'non_xml', [L('All school reports, including data requests, stay in formats other than XML', ['ROLL-9', 'will remain in formats other than XML'])], ['ROLL-9']);
  }
}

export function decideIrs(i: IrsTraceInput): Decision {
  return { ...decideIrsCore(i), context: irsContext(i) };
}

// Reused instruction lines, each pinned to its source span.
const TIMING = L(
  'To keep the original received date, IRS must receive an acceptable replacement within 60 days after the rejected status of the original transmission became available.',
  ['REP-4', 'no later than 60 days after the date the rejected status of the original transmission was available'],
  ['REP-4', 'treated as filed on the original transmission received date'],
);
const NEW_UTID_R = (f: string, frag: string) => L('TransmissionTypeCd R and a new UniqueTransmissionId', [f, frag]);
const EXT_8809 = L(
  'File the rejected Form 8809 extension request again as a new original transmission (TransmissionTypeCd O) before the filing due date. Extension requests cannot be corrected or replaced.',
  ['EXT-1', 'If a Submission2Grp containing only Form 8809 is rejected, file an original again'],
  ['EXT-1', 'Cannot be corrected or replaced'],
);
const THEN_REPLACE = L('Replace the other rejected (information return) submissions as follows:', ['REP-1', 'An individual original submission within a transmission can be rejected']);

function decideIrsCore(i: IrsTraceInput): Decision {
  const q: string[] = [];
  if (!i.ack_status) {
    q.push('What is the IRIS acknowledgement status: Accepted, Accepted with Errors, Partially Accepted, or Rejected?');
    return ask(q);
  }

  // Normalize deprecated aliases; refuse contradictory combinations instead of guessing.
  let issue = i.record_issue;
  if (i.wrong_form_type) {
    if (issue && issue !== 'wrong_form_type') return ask(['wrong_form_type is true but record_issue says otherwise. Which is it?']);
    issue = 'wrong_form_type';
  }
  if (i.wrong_form_type === false && issue === 'wrong_form_type') return ask(['wrong_form_type is false but record_issue is wrong_form_type. Which is it?']);
  let content = i.rejected_content;
  if (i.form_8809_only) {
    if (content && content !== 'form_8809_only') return ask(['form_8809_only is true but rejected_content says otherwise. Which is it?']);
    content = 'form_8809_only';
  }
  if (i.form_8809_only === false && content === 'form_8809_only') return ask(['form_8809_only is false but rejected_content is form_8809_only. Which is it?']);

  const contentQ = 'Did the rejected submissions contain only Form 8809 extension requests, only information returns, or both?';

  // Accepted or Accepted with Errors: a correction depends on the record, not the transmission status.
  if (i.ack_status === 'Accepted' || i.ack_status === 'Accepted with Errors') {
    if (!issue) {
      q.push('Does a specific accepted record need a change? Answer none, incorrect name or TIN, incorrect amounts, incorrect code or indicator, should not have been filed, or wrong form type.');
      return ask(q);
    }
    if (issue === 'none') {
      const lines = [
        L('An accepted transmission by itself does not call for a correction. Corrections apply when IRS notifies you of errors on filed returns, you find an error, or the recipient reports one.', ['COR-6', 'The correction process can be utilized when']),
      ];
      if (i.ack_status === 'Accepted with Errors') {
        lines.push(L('Review the error list in the acknowledgement. IRS notification of errors on filed returns is a trigger for the correction process.', ['ACK-1', 'A list of errors will be provided'], ['COR-6', 'The IRS notifies the Transmitter of one or more errors']));
        lines.push(L('Manifest and Submission Header errors with "Report Error" severity cannot be corrected; provide the missing data in later transmissions.', ['COR-6', 'Report Error" severity may not be corrected']));
      }
      return det('No correction is needed for this record.', 'no_action', lines, i.ack_status === 'Accepted with Errors' ? ['COR-6', 'ACK-1', 'COR-1'] : ['COR-6', 'COR-1']);
    }
    if (!i.original_intake) return ask(['Was the original return accepted through IRIS, through FIRE, or through a third party whose UniqueRecordId is not available?']);
    if (i.original_intake !== 'IRIS' && i.prior_correction_accepted === undefined) {
      return ask(['Has IRIS already accepted an earlier correction of this record?']);
    }
    return correction(issue, i.original_intake, i.prior_correction_accepted);
  }

  if (i.ack_status === 'Partially Accepted') {
    if (!i.transmission_type) return ask(['Was the Partially Accepted transmission an original (O), a replacement (R), or a correction (C)?']);
    if (i.transmission_type === 'C') {
      // Pub 5718 states the rule for a Rejected correction transmission, not a Partially Accepted one.
      // The stage line depends on what the rejected records were correcting: the
      // 2-step procedure (COR-3) is cited as support only for a wrong form type, stays conditional
      // background when the record issue is unknown, and is never cited for any other record issue.
      if (issue === 'none') return ask(['record_issue is none, but the rejected records were corrections. What were they correcting: an incorrect name or TIN, incorrect amounts, an incorrect code or indicator, a return that should not have been filed, or a wrong form type?']);
      const resend: Cite = ['REP-6', 'resend the transmission following correction procedures'];
      const stage =
        issue === 'wrong_form_type'
          ? I('Resend each rejected corrected record as Step 1 of the 2-step correction (0 in all payment amounts); file the new original on the correct form only after that correction is Accepted', resend, ['COR-2', 'Prepare a new transmission with'], ['COR-3', 'Follow steps for a one-step correction, entering "0" in all payment amounts'], ['COR-3', 'Once the first correction is Accepted'])
          : issue === 'should_not_have_been_filed'
            ? I('Resend each rejected corrected record as a 1-step correction that enters 0 for all amounts', resend, ['COR-2', 'Prepare a new transmission with'], ['COR-5', 'To correct, enter "0" for all amounts'])
            : issue
              ? I('Resend each rejected corrected record as a 1-step correction', resend, ['COR-2', 'Prepare a new transmission with'])
              : I('Resend each rejected corrected record under the procedure it was filed under: a 1-step correction (0 for all amounts if the return should not have been filed), or, only if the record was filed on the wrong form type, Step 1 of the 2-step correction (0 in all payment amounts)', resend, ['COR-2', 'Prepare a new transmission with'], ['COR-5', 'To correct, enter "0" for all amounts'], ['COR-3', 'Follow steps for a one-step correction, entering "0" in all payment amounts']);
      return det(
        'Inferred: fix the rejected corrected records and resend them as a correction, following the correction procedure of the stage they belonged to. The type stays C.',
        'resend_as_correction',
        [
          I('TransmissionTypeCd C for the rejected corrected records', resend, ['REP-6', 'Only transmissions that contained original records']),
          stage,
          I('The accepted corrections in the same transmission stand and need no action', ['REP-6', 'accepted and rejected one or more submissions contained in the transmission'], ['REP-6', 'None of the records included in a transmission/submission that are rejected are maintained']),
          L('Inferred, not stated by Pub 5718: Sec. 6.3 addresses a Rejected correction transmission only', ['REP-6', 'If a transmission containing corrected records is rejected']),
        ],
        issue === 'wrong_form_type' ? ['REP-6', 'COR-2', 'COR-3'] : issue === 'should_not_have_been_filed' ? ['REP-6', 'COR-2', 'COR-5'] : ['REP-6', 'COR-2'],
        issue ? [] : ['COR-3', 'COR-5'],
      );
    }
    if (!content) return ask([contentQ]);
    if (content === 'form_8809_only') {
      return det('Accepted submissions stay filed. Refile the rejected Form 8809 group as an original, not a replacement.', 'refile_original_8809', [EXT_8809], ['EXT-1']);
    }
    if (i.transmission_type === 'R') {
      if (!i.replacement_scope) return ask(['Did this replacement transmission replace a whole rejected transmission, or rejected submissions from a Partially Accepted original?']);
      if (i.replacement_scope === 'whole_transmission') {
        return withhold(
          'Pub 5718 does not say which submission identifier to use when a whole-transmission replacement comes back Partially Accepted.',
          'IRS question: when a whole-transmission replacement comes back Partially Accepted, which replacement procedure applies to its rejected submissions (Sec. 6.4.1 submission replacement or Sec. 6.4.2 chain), and then which identifier goes in which block?',
          ['REP-2', 'REP-3', 'REP-5'],
        );
      }
      return submissionChain(content === 'mixed');
    }
    // Original (O), Partially Accepted
    if (i.replacement_already_rejected) return submissionChain(content === 'mixed');
    const lines = [
      NEW_UTID_R('REP-3', "A 'UniqueTransmissionId' for the replacement transmission - A 'TransmissionTypeCd' in the Manifest whose value is \"R\""),
      L('OriginalUniqueSubmissionId in each replacement SubmissionHeader = UniqueSubmissionId of the rejected submission', ['REP-3', "populating the data element 'OriginalUniqueSubmissionId' in each replacement Submission (SubmissionHeader)"]),
      L('Do not include OriginalReceiptId in the Manifest, new submissions, or duplicate replacement submissions', ['REP-3', "Include the 'OriginalReceiptId' element in the Manifest"], ['REP-3', 'duplicate replacement submission(s) within the same transmission']),
      L('Include all data from each rejected submission, because IRIS kept none of it', ['REJ-2', 'including all data submitted in the original file'], ['REJ-2', 'must contain all the records submitted to IRS for processing']),
      TIMING,
    ];
    if (content === 'mixed') lines.unshift(EXT_8809, THEN_REPLACE);
    return det(
      'Replace only the rejected submissions in a new replacement transmission. Accepted submissions stay filed, and errors found later in them are fixed with a correction.',
      content === 'mixed' ? 'refile_8809_and_replace_rejected_submissions' : 'replace_rejected_submissions',
      lines,
      content === 'mixed' ? ['EXT-1', 'REP-3', 'REP-1', 'REJ-2', 'REP-4', 'COR-1'] : ['REP-3', 'REP-1', 'REJ-2', 'REP-4', 'COR-1'],
    );
  }

  // Rejected
  if (!i.rejection_stage) q.push('Was it rejected before a ReceiptId was issued, for an XML Schema Validation Error, or for business rules after receipt?');
  if (!i.transmission_type) q.push('Was the rejected transmission an original (O), a replacement (R), or a correction (C)?');
  if (q.length) return ask(q);

  const size = L('The transmission must not exceed 100 MB', ['REJ-1', '100-MB limit']);
  if (i.rejection_stage === 'pre_receipt') {
    return det(
      `Fix the problem and resend with the same TransmissionTypeCd (${i.transmission_type}).`,
      'resend_same_type',
      [L(`Resend as ${i.transmission_type}`, ['REJ-1', "resend the transmission using the same 'TransmissionTypeCd' of the rejected transmission"]), size],
      ['REJ-1'],
    );
  }
  if (i.rejection_stage === 'xml_schema_validation') {
    if (i.transmission_type === 'O') {
      return det(
        'Fix the XML and resend it as an original (O). A transmission rejected for an XML Schema Validation Error cannot be replaced.',
        'resend_as_original',
        [L('TransmissionTypeCd O', ['REJ-3', 'These transmissions must be resent as the "Original."'], ['REJ-3', "using the same 'TransmissionTypeCd' of the rejected transmission"]), L('Do not send a replacement (R)', ['REJ-3', "they can't be replaced"]), L('The transmission must not exceed 100 MB', ['REJ-3', '100-MB limit'])],
        ['REJ-3'],
      );
    }
    return withhold(
      `Pub 5718 Sec. 6.2 conflicts for a rejected ${i.transmission_type === 'C' ? 'correction (C)' : 'replacement (R)'}: it says to resend as the "Original" and also to resend with the same TransmissionTypeCd. It does say this rejection cannot be replaced.`,
      'IRS question: is a C or R transmission rejected for an XML Schema Validation Error resent as O or with its own type?',
      ['REJ-3'],
    );
  }

  // business_rule
  if (!content) return ask([contentQ]);
  if (content === 'form_8809_only') return det('Refile the Form 8809 extension request as an original, not a replacement.', 'refile_original_8809', [EXT_8809], ['EXT-1']);
  if (content === 'mixed') {
    return withhold(
      'Pub 5718 does not say how to split a fully rejected transmission that mixes a Form 8809-only group with information returns: a replacement must contain all records of the rejected transmission, while a rejected 8809 group must be refiled as an original.',
      'IRS question: in a fully rejected mixed transmission, is the 8809 group refiled as an original while the rest is replaced as a whole transmission?',
      ['EXT-1', 'REP-2', 'REJ-2'],
    );
  }
  if (i.transmission_type === 'C') {
    // the procedure is the one the rejected correction was filed under. Step 1 of a
    // 2-step correction (COR-3) only for a wrong form type; conditional background when unknown.
    if (issue === 'none') return ask(['record_issue is none, but the rejected transmission was a correction. What was it correcting: an incorrect name or TIN, incorrect amounts, an incorrect code or indicator, a return that should not have been filed, or a wrong form type?']);
    const mechanics = ['COR-2', "The 'CorrectedInd' in each correction record must be set to"] as const;
    const issuer = ['COR-2', 'IssuerDetail in the SubmissionHeader must be the same'] as const;
    const procedure =
      issue === 'wrong_form_type'
        ? L('Resend it as Step 1 of the 2-step correction: a 1-step correction with 0 in all payment amounts (CorrectedInd 1, the complete record, the same IssuerDetail, and PrevSubmittedRecRecipientGrp with the record identifier); file the new original on the correct form only after that correction is Accepted', mechanics, issuer, ['COR-3', 'Follow steps for a one-step correction, entering "0" in all payment amounts'], ['COR-3', 'Once the first correction is Accepted'])
        : issue === 'should_not_have_been_filed'
          ? L('Follow the 1-step correction procedures and enter 0 for all amounts: CorrectedInd 1, the complete record, the same IssuerDetail, and PrevSubmittedRecRecipientGrp with the record identifier', mechanics, issuer, ['COR-5', 'To correct, enter "0" for all amounts'])
          : issue
            ? L('Follow the 1-step correction procedures: CorrectedInd 1, the complete record, the same IssuerDetail, and PrevSubmittedRecRecipientGrp with the record identifier', mechanics, issuer)
            : L('Follow the correction procedure the rejected correction was filed under: a 1-step correction (CorrectedInd 1, the complete record, the same IssuerDetail, and PrevSubmittedRecRecipientGrp with the record identifier; 0 for all amounts if the return should not have been filed), or, only if the record was filed on the wrong form type, Step 1 of the 2-step correction (0 in all payment amounts)', mechanics, issuer, ['COR-5', 'To correct, enter "0" for all amounts'], ['COR-3', 'Follow steps for a one-step correction, entering "0" in all payment amounts']);
    return det(
      'Fix the problem and resend the corrected records following correction procedures. The type stays C.',
      'resend_as_correction',
      [L('TransmissionTypeCd C', ['REP-1', "'TransmissionTypeCd' remains \"C\""]), procedure],
      issue === 'wrong_form_type' ? ['REP-1', 'COR-2', 'COR-3'] : issue === 'should_not_have_been_filed' ? ['REP-1', 'COR-2', 'COR-5'] : ['REP-1', 'COR-2'],
      issue ? [] : ['COR-3', 'COR-5'],
    );
  }
  if (i.transmission_type === 'R') {
    if (!i.replacement_scope) return ask(['Did the rejected replacement replace a whole rejected transmission, or rejected submissions from a Partially Accepted original?']);
    if (i.replacement_scope === 'submissions') return submissionChain(false);
    return wholeTransmission(true);
  }
  return wholeTransmission(Boolean(i.replacement_already_rejected));
}

function wholeTransmission(chain: boolean): Decision {
  return det(
    'Replace the entire transmission with a replacement transmission.',
    'replace_transmission',
    [
      NEW_UTID_R('REP-2', "A 'UniqueTransmissionId' for the replacement transmission in the Manifest that is unique for each transmission"),
      chain
        ? L('OriginalReceiptId in the Manifest = Receipt ID of the EARLIEST rejected transmission in the chain (the one with TransmissionTypeCd O)', ['REP-2', 'references the EARLIEST rejected Transmission in the chain'], ['REP-2', 'first rejected transmission in the chain which contained'])
        : L('OriginalReceiptId in the Manifest = Receipt ID of the rejected transmission', ['REP-2', "using the Receipt ID from the Rejected Transmission to populate the Manifest Data element 'OriginalReceiptId'"]),
      L('Do not include OriginalUniqueSubmissionId, new submissions, or replace individual submissions', ['REP-2', "Include the 'OriginalUniqueSubmissionId' in the Submission Header - Try to replace individual submissions"]),
      L('Include all records from the rejected transmission, because IRIS kept none of them', ['REJ-2', 'including all data submitted in the original file'], ['REJ-2', 'must contain all the records submitted to IRS for processing']),
      TIMING,
    ],
    ['REP-2', 'REP-1', 'REJ-2', 'REP-4'],
  );
}

function submissionChain(mixed: boolean): Decision {
  const lines = [
    NEW_UTID_R('REP-5', "A 'UniqueTransmissionId' for the replacement transmission - A 'TransmissionTypeCd' in the Manifest whose value is \"R\""),
    L('OriginalUniqueSubmissionId in each replacement SubmissionHeader = UniqueSubmissionId of the EARLIEST rejected submission in the chain, taken from the original Partially Accepted transmission', ['REP-5', 'within the earliest rejected Submission in a sequence within a "Partially Accepted" Transmission'], ['REP-5', 'always replace the first rejected submission in the chain']),
    L('Do not include OriginalReceiptId in the Manifest, new submissions, or duplicate replacement submissions', ['REP-5', "Include the 'OriginalReceiptId' element in the Manifest"], ['REP-5', 'that was rejected - Include duplicate replacement submission(s)']),
    L('Do not reference a submission inside the rejected replacement transmission', ['REP-5', 'Replace a submission within a Submission Replacement Transmission that was rejected']),
    L('Include all data from each rejected submission, because IRIS kept none of it', ['REJ-2', 'including all data submitted in the original file']),
    TIMING,
  ];
  if (mixed) lines.unshift(EXT_8809, THEN_REPLACE);
  return det(
    'Send another replacement transmission for the rejected submissions, referencing the earliest rejected submission from the original Partially Accepted transmission.',
    mixed ? 'refile_8809_and_replace_submission_chain' : 'replace_submission_chain',
    lines,
    mixed ? ['EXT-1', 'REP-5', 'REP-1', 'REJ-2', 'REP-4'] : ['REP-5', 'REP-1', 'REJ-2', 'REP-4'],
  );
}

function correction(
  issue: NonNullable<IrsTraceInput['record_issue']>,
  intake: NonNullable<IrsTraceInput['original_intake']>,
  priorAccepted: boolean | undefined,
): Decision {
  if (intake !== 'IRIS' && priorAccepted) {
    // Sec. 6.5 gives the alternate identifiers because FIRE records have no IRIS UniqueRecordId;
    // after an accepted IRIS correction the record has one, and Pub 5718 does not say which applies.
    return withhold(
      'Pub 5718 Sec. 6.5 gives alternate identifiers (OtherIntakeSystemInd and OtherIntakeSystemNm, no UniqueRecordId) because a record filed outside IRIS has no IRIS UniqueRecordId. Sec. 6.1.1 says a later correction uses the UniqueRecordId of the most recently accepted correction. Once IRIS has accepted a correction of a FIRE or third-party record, the publication does not say which rule governs the next correction.',
      'IRS question: for a further correction of a record originally filed outside IRIS, after IRIS accepted an earlier correction of it, is the UniqueRecordId of that accepted correction used, or OtherIntakeSystemInd and OtherIntakeSystemNm again?',
      ['COR-4', 'COR-2'],
    );
  }
  const ids: Line[] =
    intake === 'IRIS'
      ? [
          priorAccepted
            ? L('PrevSubmittedRecRecipientGrp with the UniqueRecordId (ReceiptId|SubmissionId|RecordId) of the most recently accepted correction', ['COR-2', "use the 'UniqueRecordId' associated with the most recently accepted correction"], ['COR-2', 'concatenation of ReceiptId|SubmissionId|RecordId'])
            : L(
                priorAccepted === false
                  ? 'PrevSubmittedRecRecipientGrp with the UniqueRecordId (ReceiptId|SubmissionId|RecordId) of the original record'
                  : 'PrevSubmittedRecRecipientGrp with the UniqueRecordId (ReceiptId|SubmissionId|RecordId) of the original record, or of the most recently accepted correction if one was already accepted',
                ['COR-2', "Include the PrevSubmittedRecRecipientGrp with the 'UniqueRecordId'"],
                ['COR-2', 'concatenation of ReceiptId|SubmissionId|RecordId'],
                ['COR-2', 'An original can only be corrected once'],
              ),
        ]
      : [
          L(`PrevSubmittedRecRecipientGrp with OtherIntakeSystemInd "true" and OtherIntakeSystemNm "${intake === 'FIRE' ? 'FIRE' : 'Third Party'}"`, ['COR-4', "must complete the 'PrevSubmittedRecRecipientGrp' element"], ['COR-4', "'OtherIntakeSystemInd' must be set to \"true\""], intake === 'FIRE' ? ['COR-4', 'the value "FIRE" must be used'] : ['COR-4', 'the value "Third Party" must be used']),
          L('Do not send a UniqueRecordId', ['COR-4', "'UniqueRecordId' element is not required and must not be provided"]),
          intake === 'FIRE'
            ? L('Identifying data must match the original FIRE submission; missing or wrong intake elements may reject the correction', ['COR-4', 'consistent with the data reported on the original FIRE submission'], ['COR-4', 'may result in the rejection of the corrected return'])
            : I('Inferred: keep identifying data consistent with the original third-party submission (Pub 5718 states this for FIRE submissions); missing or wrong intake elements may reject the correction', ['COR-4', 'consistent with the data reported on the original FIRE submission'], ['COR-4', 'may result in the rejection of the corrected return']),
        ];
  // The one-step requirements, which the two-step procedure's first step incorporates by reference.
  const oneStep: Line[] = [
    L('TransmissionTypeCd C; do not mix original and corrected records', ['COR-2', "Prepare a new transmission with 'TransmissionTypeCd' \"C\""]),
    L('One IR Submission Group per form type and issuer, with the same IssuerDetail in the SubmissionHeader as the original submission', ['COR-2', 'IssuerDetail in the SubmissionHeader must be the same as the original submission']),
    L('Send the complete record, not only the corrected data, with CorrectedInd 1', ['COR-2', 'Include the complete record for correction'], ['COR-2', "The 'CorrectedInd' in each correction record must be set to"]),
    ...ids,
  ];
  const support = intake === 'IRIS' ? ['COR-1', 'COR-2', 'COR-6', 'SCOPE-1'] : ['COR-1', 'COR-2', 'COR-4', 'COR-6', 'SCOPE-1'];
  if (issue === 'wrong_form_type') {
    return det(
      'Use the 2-step correction: correct the record with 0 in all payment amounts, then file a new original on the correct form after that correction is Accepted.',
      'two_step_correction',
      [
        L('Step 1: a 1-step correction with 0 in all payment amounts, meeting every 1-step requirement below', ['COR-3', 'Follow steps for a one-step correction, entering "0" in all payment amounts']),
        ...oneStep.map((l) => ({ ...l, text: `Step 1: ${l.text}` })),
        L('Step 2: once the Step 1 correction is Accepted, a new transmission with TransmissionTypeCd O', ['COR-3', 'Once the first correction is Accepted']),
        L('Step 2: an IRSubmissionGrp with the correct form type in the IRSubmissionHeader and IRSubmissionDetail', ['COR-3', 'Include an IRSubmissionGrp with the correct form type']),
      ],
      [...support, 'COR-3'],
    );
  }
  if (issue === 'should_not_have_been_filed') {
    return det('File a 1-step correction that enters 0 for all amounts. Do not file the original again.', 'one_step_correction_zero_amounts', [L('All amounts 0', ['COR-5', 'To correct, enter "0" for all amounts']), ...oneStep], [...support, 'COR-5']);
  }
  return det('File a 1-step correction through IRIS with the corrected values. Do not file the original again.', 'one_step_correction', [L('Do not file the original again', ['COR-1', 'Do not file an original again']), ...oneStep], [...support, 'COR-5']);
}

function ask(questions: string[]): Decision {
  return { determination: null, questions };
}

function withhold(reason: string, irsQuestion: string, findings: string[]): Decision {
  const details = [`Issue: ${reason}`, irsQuestion.replace(/^IRS question: /, 'Open question: ')];
  return {
    determination: { action: `Cannot resolve from the published source. ${reason}`, outcome: 'needs_irs_clarification', details, findings, basis: 'unresolved', lines: details.map((text) => ({ text, cites: [] })) },
    questions: [],
  };
}

function det(action: string, outcome: string, lines: Line[], findings: string[], background: string[] = []): Decision {
  const basis = lines.some((l) => l.inferred) ? 'inferred' : 'verified';
  return { determination: { action, outcome, details: lines.map((l) => l.text), findings, ...(background.length ? { background } : {}), basis, lines }, questions: [] };
}
