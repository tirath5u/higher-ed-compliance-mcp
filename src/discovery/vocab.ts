// Request-boundary checks for live discovery. Every word an upstream provider will see is
// built here from a controlled public vocabulary, numbers in fixed shapes and public citation
// patterns. Anything else (a name, an ID, an SSN, an email, a URL, a sentence) is refused, and
// the refusal names only the position of the failing word, never the word.

/** Public research vocabulary. Lower case. Extend here; the search layer does not change. */
const WORDS = `
a about academic accept accepted acceptance accreditation accrediting acknowledgement acknowledgment
act action active activity actual additional address adjusted adjustment administrative administrator
admission adult advance after agency aggregate aid aim allocation allowance alternate amendment
amendments amount amounts and annual announcement announcements anticipated appeal applicant
application applications apply approval approved as attendance audit auditor authority award awards
awarded b balance bank based basic before begin benefit benefits between billed borrower borrowers
box boxes break budget by calendar campus campus-based cancel cancellation cap capped cash
certification certify change changes charge charges checklist child citizen citizenship claim class
clock closed closure code codes cod cohort college comment comments common communication compliance
component components conference confirmation consent consolidation contact content continuing contribution
contributor correction corrections cost costs counseling course coursework credit credits criminal
cutoff data date dates days deadline deadlines dear default deferment definition definitions delete
deleted dependency dependent deposit derivation description determination direct disability disbursement
disbursements disclosure discharge distance document documentation documents drug dual e-file earnings
education educational edit edits effective efc electronic element elements eligibility eligible
employment end endorser enrollment enrollments entrance equity error errors estimated exception
exceptions exit expected expense expenses extension faa facility factor fafsa false family fbs federal
fee fees fellowship field fields file filer filing final financial fire fiscal fisap flag flags
for foreign forgiveness form forms format formats foster fraud full full-time fund funds fws gainful
general gen gift give grace grade graduate grant grants guidance guide handbook half half-time
handbook health hea hearing hold holder homeless hope hours identification identifier identifiers
identity import inclusive income independent indicator information initial institution institutional
institutions instructions intensity interest interim international iris irs isir isirs issuer itin
job key late leave legal lender less-than-half-time level leu liability lifetime limit limits loan loans
location lump maintenance manual mandate master maximum medical member message military minimum
missing modification modernization month monthly mpn multiple name national need negotiated new
nonterm notice notices notification nslds number numbers obbb oe of office officer official offset
on online operating optional order origination originations other out outreach overaward overpayment
paid parent parents part part-time participation partner partners payment payments pell pending period
periods personal plan plus policy portal post posting prepaid preparer previous prior private
procedure procedures process processing professional program programs proposed provision provisions
publication published purpose qualified qualifying question questions rate rates receipt receipts
recalculation received recertification record records reduction reductions refund refunds regulation
regulations reimbursement reinstatement reject rejected rejects related release remedial reopen
repayment replacement replacements report reporting reports request required requirement requirements
residency response responses retention return returns review revised revision rights rule rulemaking
rules safeguards sai sap satisfactory schedule schema schemas scholarship scholarships school schools
score section sections security selection self semester sequence service servicer servicing session
short simplification social sor special specification specifications standard standards state status
statement student students study subsidized substantially summer supplemental suspension system
systems table tax taxable taxpayer teach technical term terms test third tin title transaction
transcript transfer transmission transmissions transmitter treatment tuition type types unique
unit unsubsidized update updates usage use user valid validation value values verification version
versions veteran veterans volume volumes w-2 waiver week weeks withdrawal withdrawn work workforce
worksheet worksheets xml xsd year years
reference references layout layouts dictionary log tracking guide guides volume subject november december january february march april may june july august september october 2026-2027 isir-related fps saig message class training agenda conference cod-related electronic-announcement letter letters colleague bulletin bulletins handbook-related
1098-t 1098-e 1099 1099-misc 8809 cfr fr ecfr govinfo usc
`;
const STOP = new Set(['a', 'an', 'and', 'or', 'of', 'for', 'the', 'in', 'to', 'vs', 'versus', 'on', 'by', 'with', 'from', 'at']);
const VOCAB = new Set(WORDS.split(/\s+/).filter(Boolean));
export const VOCABULARY: ReadonlySet<string> = VOCAB;

/** Adds words that are public by construction, such as element names from the bundled official XSDs. */
export function registerVocabulary(words: Iterable<string>): void {
  for (const w of words) if (/^[a-z][a-z0-9]{2,60}$/.test(w)) VOCAB.add(w);
}

/** Number and code shapes that are public by construction: edit, box, section and year numbers. */
const SHAPES: readonly RegExp[] = [
  /^\d{1,4}[a-z]?$/, // edit 150, box 1, part 685, year 2026, comment code 12a
  /^\d{4}-\d{2}$/, // award year 2026-27
  /^\d{1,3}\.\d{1,4}[a-z]?(-\d{1,2})?$/, // section 685.203, 1.6050s-1
  /^\(\w{1,4}\)(\(\w{1,4}\))*$/, // paragraph (a)(1)
  /^[a-z]{2,5}-\d{2}-\d{2}$/, // DCL ID gen-26-01
  /^5\.0[a-z]$/, // COD schema 5.0e
];

export const LIMITS = { maxTerms: 6, maxWordsPerTerm: 6, maxTermChars: 60, maxNumbersPerTerm: 2, maxNumbersTotal: 6 } as const;

/** A number-shaped word (150, 2026-27, 685.203, 5.0e, (a)(1)). */
const numeric = (w: string) => /^[\d(]/.test(w) && !VOCAB.has(w);

export class BoundaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BoundaryError';
  }
}

// Shapes that must never leave the machine, checked before the vocabulary as a second line.
const FORBIDDEN: readonly RegExp[] = [
  /\d{3}-?\d{2}-?\d{4}/, // SSN or TIN shape
  /\d{7,}/, // long identifiers
  /@/, // email
  /:\/\/|www\./i, // URL
  /[\\]|[a-z]:\//i, // file path
];

/** Validates public research terms and returns them normalized (lower case, single spaces).
 *  These checks limit what can be sent to public vocabulary and public number shapes, and a
 *  number must travel with a vocabulary word ("edit 150", not "150"), so a bare short ID is
 *  refused. They cannot tell whether a string of public words describes a private matter:
 *  callers must send research terms, never case facts. */
export function checkTerms(terms: readonly string[]): string[] {
  if (terms.length > LIMITS.maxTerms) throw new BoundaryError(`too many terms (max ${LIMITS.maxTerms})`);
  let numbers = 0;
  const out = terms.map((raw, ti) => {
    const t = String(raw).toLowerCase().replace(/\s+/g, ' ').trim();
    if (!t || t.length > LIMITS.maxTermChars) throw new BoundaryError(`term ${ti + 1} is empty or longer than ${LIMITS.maxTermChars} characters`);
    if (FORBIDDEN.some((r) => r.test(t))) throw new BoundaryError(`term ${ti + 1} has an identifier, email, URL or path shape`);
    const words = t.split(' ');
    if (words.length > LIMITS.maxWordsPerTerm) throw new BoundaryError(`term ${ti + 1} has more than ${LIMITS.maxWordsPerTerm} words`);
    words.forEach((w, wi) => {
      if (STOP.has(w) || VOCABULARY.has(w) || SHAPES.some((r) => r.test(w))) return;
      throw new BoundaryError(`term ${ti + 1}, word ${wi + 1} is not in the public research vocabulary`);
    });
    const nums = words.filter(numeric).length;
    if (nums && !words.some((w) => !numeric(w) && !STOP.has(w))) throw new BoundaryError(`term ${ti + 1} is only numbers; name what the number is (for example "edit 150" or "box 1")`);
    if (nums > LIMITS.maxNumbersPerTerm) throw new BoundaryError(`term ${ti + 1} has more than ${LIMITS.maxNumbersPerTerm} numbers`);
    numbers += nums;
    return t;
  });
  if (numbers > LIMITS.maxNumbersTotal) throw new BoundaryError(`the terms have more than ${LIMITS.maxNumbersTotal} numbers in all`);
  return out;
}

/** Public citation forms accepted as structured filters. */
export const CITATION_PATTERNS = {
  cfr: /^(\d{1,2}) CFR (\d{1,4})(?:\.(\d{1,4}[a-z]?(?:-\d{1,2})?))?$/i,
  fr: /^(\d{1,3}) FR (\d{1,6})$/i,
  fr_doc: /^(\d{4}-\d{5})$/,
} as const;
