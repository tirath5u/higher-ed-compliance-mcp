import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSources, locateQuote } from './sources.js';
import { loadTopics, type Finding, type LinkStatus } from './crosswalk.js';
import { decideFsa, decideIrs, type Decision, type Determination, type Line } from './decide.js';
import type { FsaTraceInput, IrsTraceInput } from './catalog.js';
import { pkgPath } from './paths.js';
import { normalize } from './normalize.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

export const ANSWER_CONTRACT = [
  'Short answer (2-3 sentences).',
  'What it is and why it exists, citing the legal_authority findings only for what they support.',
  'How it works operationally, keeping schema_syntax and operational_rule findings distinct.',
  'Where else it shows up: only the ripple edges in this packet.',
  'Academic calendar dimension, when it affects applicability, timing or calculation. Say so when the packet lists it as unknown.',
  'What it means for a school or filer: the next step.',
  'Implementation implications supported by public sources.',
  'Open questions and not-yet-published items: every unknown and pending finding.',
  'Sources: for each cited finding give publisher, title, revision, pinpoint and retrieved date from the evidence.',
  'Never state a fact that is not in a supported finding. Never do arithmetic: numeric results need a calculator receipt.',
  'Present Inferred lines and findings as inferences, conditional findings only with their condition, and Secondary findings as attribution. Never use withheld statements.',
];

export interface EvidenceOut {
  source_id: string;
  title: string;
  publisher: string;
  revision: string;
  url: string;
  pinpoint: string;
  quote: string;
  sha256: string;
  retrieved: string;
  verified: boolean;
  /**
   * How the quote relates to the source. The quote is matched after folding
   * typographic quotes, dashes, bullets and whitespace, so it is not verbatim.
   */
  quote_form: 'typography_normalized';
  /** Exact occurrence in the hashed source text. */
  locator?: {
    occurrence: number;
    occurrences: number;
    /** For XML: the raw lines. For PDF and HTML: the extracted text, which the extractor already normalized. */
    source_text: 'raw_xml' | 'extracted_normalized_text';
    excerpt: string;
    line_start?: number;
    line_end?: number;
    element_path?: string;
  };
}

export interface FindingOut {
  id: string;
  layer: Finding['layer'];
  label: Finding['label'];
  status: LinkStatus;
  claim: string;
  applicability: string;
  effective: string;
  evidence: EvidenceOut[];
  withheld_reason?: string;
  /** applies, conditional (an input it depends on is unknown) or not_applicable. */
  applicability_status?: Applicability;
  conditional_on?: string[];
}

interface Capability {
  id: string;
  planned: string | null;
  source_verified: string | null;
  tested: string | null;
  tested_commit?: string | null;
  tested_version?: string | null;
  receipt?: string | null;
  candidate?: string | null;
  release_state?: string | null;
  released: string | null;
  platform_receipts?: { platform: string; receipt: string }[];
  /** Computed at runtime: the bundled receipt file matches the recorded hash and passed. */
  receipt_verified?: boolean;
}

/** Versioned, auditable reference to one bundled receipt, checked at runtime. */
export interface ReceiptRef {
  path: string;
  sha256: string;
  receipt_version: number | null;
  version: string | null;
  commit: string | null;
  platform: string | null;
  verified: boolean;
}

/** Platforms and clients with no bundled receipt stay explicitly unknown. */
export const KNOWN_PLATFORMS = ['win32', 'linux', 'darwin'] as const;
export const KNOWN_CLIENTS = ['claude_code', 'claude_desktop', 'codex_cli', 'antigravity'] as const;

function readiness(id: string) {
  const cap = readCapability(id);
  const refs = [...new Map([...(cap.receipt ? [{ platform: '', receipt: cap.receipt }] : []), ...(cap.platform_receipts ?? [])].map((p) => [p.receipt, p])).values()]
    .map((p) => receiptRef(p.receipt, cap.tested_commit ?? null));
  const platforms = Object.fromEntries(
    KNOWN_PLATFORMS.map((pl) => {
      const r = refs.find((x) => x.verified && x.platform === pl);
      return [pl, r ? { state: 'tested', receipt: `${r.path}#sha256:${r.sha256}` } : { state: 'unknown', receipt: null }];
    }),
  );
  return {
    ...cap,
    receipt_ref: refs.find((r) => cap.receipt === `${r.path}#sha256:${r.sha256}`) ?? null,
    platforms,
    // No client receipt ships in the package: client smoke tests are reviewed outside it.
    clients: Object.fromEntries(KNOWN_CLIENTS.map((c) => [c, { state: 'unknown', receipt: null }])),
    artifact_binding:
      'The release asset verify-release.json records the SHA-256 of the distributed tarball and the tool calls run from it. A file inside the tarball cannot carry the hash of the archive that contains it.',
  };
}

function receiptRef(ref: string, testedCommit: string | null): ReceiptRef {
  const [file = '', hash = ''] = ref.split('#sha256:');
  const out: ReceiptRef = { path: file, sha256: hash, receipt_version: null, version: null, commit: null, platform: null, verified: false };
  if (!file || !hash || file.includes('..') || !/^receipts\/test-receipt-[^/]+\.json$/.test(file)) return out;
  try {
    const body = readFileSync(pkgPath(...file.split('/')));
    const r = JSON.parse(body.toString('utf8')) as { receipt_version?: number; version?: string; commit?: string; platform?: string; platform_key?: string; passed?: boolean; working_tree_clean?: boolean };
    out.receipt_version = r.receipt_version ?? null;
    out.version = r.version ?? null;
    out.commit = r.commit ?? null;
    out.platform = r.platform_key ?? (r.platform ? r.platform.split(' ')[0]! : null);
    out.verified = createHash('sha256').update(body).digest('hex') === hash && r.passed === true && r.working_tree_clean === true && Boolean(testedCommit) && r.commit === testedCommit;
  } catch {
    out.verified = false;
  }
  return out;
}

function readCapability(id: string): Capability {
  const none: Capability = { id, planned: null, source_verified: null, tested: null, released: null, receipt_verified: false };
  let cap: Capability | undefined;
  try {
    const caps = JSON.parse(readFileSync(pkgPath('status', 'capabilities.json'), 'utf8')) as { capabilities: Capability[] };
    cap = caps.capabilities.find((c) => c.id === id);
  } catch {
    return none;
  }
  if (!cap) return none;
  return { ...cap, receipt_verified: verifyReceipt(cap) };
}

/** The receipt named in the status file must be bundled, match its hash, pass, and name the tested commit. */
function verifyReceipt(cap: Capability): boolean {
  if (!cap.receipt || !cap.tested_commit) return false;
  const [file, hash] = cap.receipt.split('#sha256:');
  if (!file || !hash || file.includes('..')) return false;
  try {
    const body = readFileSync(pkgPath(...file.split('/')));
    if (createHash('sha256').update(body).digest('hex') !== hash) return false;
    const r = JSON.parse(body.toString('utf8')) as { passed?: boolean; commit?: string; working_tree_clean?: boolean };
    return r.passed === true && r.working_tree_clean === true && r.commit === cap.tested_commit;
  } catch {
    return false;
  }
}

function pinpoint(meta: { format: string; id: string }, loc: ReturnType<typeof locateQuote>): string {
  const parts: string[] = [];
  if (loc.section) parts.push(loc.section);
  if (meta.format === 'pdf') parts.push(`PDF page ${loc.page}${loc.printed_page ? ` (printed page ${loc.printed_page})` : ''}`);
  if (loc.line) parts.push(loc.line_end && loc.line_end !== loc.line ? `lines ${loc.line}-${loc.line_end}` : `line ${loc.line}`);
  return parts.length ? parts.join(', ') : 'whole document';
}

function resolveFinding(f: Finding): FindingOut {
  const sources = loadSources();
  const evidence: EvidenceOut[] = [];
  let withheld: string | undefined;
  for (const ev of f.evidence) {
    const src = sources.get(ev.source);
    if (!src) {
      withheld = `unknown source ${ev.source}`;
      continue;
    }
    const loc: ReturnType<typeof locateQuote> = src.verified ? locateQuote(src, ev.quote, ev.section, ev.occurrence) : { found: false };
    if (!src.verified) withheld = `${ev.source}: ${src.problem}`;
    else if (!loc.found) withheld = `${ev.source}: ${loc.reason ?? 'quote not found in the hashed source text'}`;
    evidence.push({
      source_id: src.meta.id,
      title: src.meta.title,
      publisher: src.meta.publisher,
      revision: src.meta.revision,
      url: src.meta.url,
      pinpoint: loc.found ? pinpoint(src.meta, loc) : 'unverified',
      quote: ev.quote,
      sha256: src.meta.sha256,
      retrieved: src.meta.retrieved,
      verified: src.verified && loc.found,
      quote_form: 'typography_normalized',
      ...(loc.found
        ? {
            locator: {
              occurrence: loc.occurrence!,
              occurrences: loc.occurrences!,
              source_text: src.raw ? ('raw_xml' as const) : ('extracted_normalized_text' as const),
              excerpt: loc.excerpt!,
              ...(loc.line ? { line_start: loc.line, line_end: loc.line_end ?? loc.line } : {}),
              ...(loc.element_path ? { element_path: loc.element_path } : {}),
            },
          }
        : {}),
    });
  }
  const out: FindingOut = {
    id: f.id,
    layer: f.layer,
    label: f.label,
    status: withheld ? 'source_unavailable' : f.status,
    claim: f.claim,
    applicability: f.applicability,
    effective: f.effective,
    evidence,
  };
  if (withheld) out.withheld_reason = withheld;
  return out;
}

export interface DetailEvidence {
  detail: string;
  label: 'Verified' | 'Inferred' | 'Unresolved';
  spans: { finding: string; source_id: string; pinpoint: string; quote: string; verified: boolean }[];
}
type PacketDetermination = Omit<Determination, 'lines'> & { detail_evidence: DetailEvidence[] };

/** Resolves each cited fragment to the finding's verified quote that contains it. */
export function lineEvidence(l: Line, byId: Map<string, FindingOut>): DetailEvidence {
  const spans = l.cites.map(([fid, frag]) => {
    const ev = byId.get(fid)?.evidence.find((e) => normalize(e.quote).includes(normalize(frag)));
    return ev
      ? { finding: fid, source_id: ev.source_id, pinpoint: ev.pinpoint, quote: ev.quote, verified: ev.verified }
      : { finding: fid, source_id: '', pinpoint: 'unresolved', quote: frag, verified: false };
  });
  return { detail: l.text, label: l.cites.length === 0 ? 'Unresolved' : l.inferred ? 'Inferred' : 'Verified', spans };
}

export type Applicability = 'applies' | 'conditional' | 'not_applicable';

/** Inputs as the decision logic reads them: values given, and values ruled out. */
export interface InputContext {
  values: Record<string, string>;
  excluded: Record<string, string[]>;
}

/**
 * Three-state applicability. A missing input never counts as a match:
 * it makes the finding conditional on that input.
 */
export function applicability(when: Finding['applies_when'], ctx: InputContext): { status: Applicability; conditional_on: string[] } {
  if ('any_of' in when && Array.isArray(when.any_of)) {
    const alts = (when.any_of as Record<string, string[]>[]).map((w) => applicability(w, ctx));
    if (alts.some((a) => a.status === 'applies')) return { status: 'applies', conditional_on: [] };
    const cond = alts.filter((a) => a.status === 'conditional');
    if (cond.length) return { status: 'conditional', conditional_on: [...new Set(cond.flatMap((a) => a.conditional_on))] };
    return { status: 'not_applicable', conditional_on: [] };
  }
  const missing: string[] = [];
  for (const [k, allowed] of Object.entries(when as Record<string, string[]>)) {
    const v = ctx.values[k];
    if (v === undefined) {
      const ruledOut = ctx.excluded[k] ?? [];
      if (allowed.length && allowed.every((a) => ruledOut.includes(a))) return { status: 'not_applicable', conditional_on: [] };
      missing.push(k);
    } else if (!allowed.includes(v)) {
      return { status: 'not_applicable', conditional_on: [] };
    }
  }
  return missing.length ? { status: 'conditional', conditional_on: missing } : { status: 'applies', conditional_on: [] };
}

function contextFrom(input: Record<string, unknown>): InputContext {
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) if (v !== undefined && k !== 'topic') values[k] = String(v);
  return { values, excluded: {} };
}

/** A finding the answer may rely on: verified evidence, and not withdrawn. */
const usable = (f: FindingOut | undefined): boolean => Boolean(f) && f!.status !== 'source_unavailable' && f!.status !== 'conflicting';

export function buildPacket(toolName: 'fsa_trace' | 'irs_trace', input: FsaTraceInput | IrsTraceInput) {
  const topic = loadTopics().get(input.topic);
  if (!topic) throw new Error(`topic not cataloged: ${input.topic}`);
  const decision: Decision = toolName === 'fsa_trace' ? decideFsa(input as FsaTraceInput) : decideIrs(input as IrsTraceInput);
  const inputs = input as unknown as Record<string, unknown>;
  const ctx = decision.context ?? contextFrom(inputs);

  const cited = new Set(decision.determination?.findings ?? []);
  const outcome = decision.determination?.outcome;
  // A determination that answers establishes its findings. One that cannot resolve only
  // cites them as context, so they stay conditional on the open question.
  const unresolvedBranch = outcome === 'needs_irs_clarification';
  const unconditional = new Set(topic.findings.filter((f) => !Object.keys(f.applies_when).length).map((f) => f.id));
  const all = topic.findings.map((f) => {
    const out = resolveFinding(f);
    const a = applicability(f.applies_when, ctx);
    // Citing a finding never makes it applicable: its status comes from its own
    // conditions. Tested: every finding an answering determination cites applies on its inputs.
    // An unresolved branch asserts nothing beyond the unconditional findings: everything else it
    // cites or that its inputs match is background, conditional on the unresolved determination.
    const background = unresolvedBranch && !unconditional.has(f.id) && (cited.has(f.id) || a.status === 'applies');
    if (background) {
      out.applicability_status = 'conditional';
      out.conditional_on = ['unresolved_determination'];
    } else {
      out.applicability_status = a.status;
      if (a.conditional_on.length) out.conditional_on = a.conditional_on;
    }
    return out;
  });
  const byId = new Map(all.map((f) => [f.id, f]));
  // Applicable and conditional findings are shown (conditional ones marked); ruled-out ones are not.
  const selected = all.filter((f) => f.applicability_status !== 'not_applicable');

  let determination: PacketDetermination | null = null;
  if (decision.determination) {
    const { lines, ...rest } = decision.determination;
    const bad = rest.findings.filter((id) => byId.get(id)?.status !== 'supported');
    determination = bad.length
      ? { ...rest, action: `Withheld: supporting evidence unavailable for ${bad.join(', ')}.`, outcome: 'withheld', details: [], detail_evidence: [] }
      : { ...rest, detail_evidence: lines.map((l) => lineEvidence(l, byId)) };
  }

  // Short answer and ripple edges inherit the status of the findings they rest on.
  const statusOf = (ids: string[]): Applicability | 'withheld' => {
    const fs = ids.map((id) => byId.get(id));
    if (fs.some((f) => !usable(f))) return 'withheld';
    if (fs.some((f) => f!.applicability_status === 'not_applicable')) return 'not_applicable';
    if (fs.some((f) => f!.applicability_status === 'conditional')) return 'conditional';
    return 'applies';
  };
  // Gate by the actual branch. An answer keeps only statements on findings it cites or
  // that hold unconditionally; an unresolved or withheld branch keeps only unconditional ones;
  // with no determination yet, applicable and conditional statements are shown, each qualified.
  const answered = Boolean(determination) && determination!.outcome !== 'needs_irs_clarification' && determination!.outcome !== 'withheld';
  const gate = (ids: string[], status: Applicability | 'withheld'): boolean => {
    if (status === 'withheld' || status === 'not_applicable') return false;
    if (!determination) return true;
    if (answered) return status === 'applies' && ids.every((id) => cited.has(id) || unconditional.has(id));
    return ids.every((id) => unconditional.has(id)) && status === 'applies';
  };
  const parts = topic.short_answer.map((p) => {
    const status = statusOf(p.findings);
    const text = p.when ? `If ${p.when}, ${p.text}` : p.text;
    return { text, findings: p.findings, status, in_answer: gate(p.findings, status) };
  });
  const shown = parts.filter((p) => p.in_answer);
  const withheldParts = parts.filter((p) => p.status === 'withheld');
  const ripple = topic.ripple
    .map((e) => {
      const f = byId.get(e.finding);
      const st = statusOf([e.finding]);
      return { ...e, status: usable(f) ? e.status : f!.status, applicability_status: st, in_answer: gate([e.finding], st) };
    })
    .filter((e) => e.applicability_status !== 'not_applicable' && (e.in_answer || e.applicability_status === 'withheld' || !determination));

  const problems = all.filter((f) => f.withheld_reason).map((f) => `${f.id}: ${f.withheld_reason}`);
  const layers = {
    schema_syntax: selected.filter((f) => f.layer === 'schema_syntax').map((f) => f.id),
    operational_rule: selected.filter((f) => f.layer === 'operational_rule').map((f) => f.id),
    legal_authority: selected.filter((f) => f.layer === 'legal_authority').map((f) => f.id),
  };
  const lead = determination ? [determination.action] : [];
  const shortAnswer = [...lead, ...shown.map((p) => p.text)].join(' ');
  const shortNote = withheldParts.length
    ? ` [Withheld: ${withheldParts.length} statement(s) rest on findings whose evidence failed verification (${[...new Set(withheldParts.flatMap((p) => p.findings.filter((id) => !usable(byId.get(id)))))].join(', ')}).]`
    : '';

  return {
    packet_version: '1',
    server: { name: SERVER_NAME, version: SERVER_VERSION },
    tool: toolName,
    topic: topic.topic,
    profile: topic.profile,
    title: topic.title,
    as_of: topic.as_of,
    scope: topic.scope,
    inputs,
    determination,
    questions_to_ask: decision.questions,
    short_answer: (shortAnswer + shortNote).trim(),
    short_answer_parts: parts.filter((p) => p.status !== 'not_applicable'),
    findings: selected,
    layers,
    authority_chain: topic.authority_chain,
    ripple,
    conflicts: topic.conflicts,
    unknowns: topic.unknowns,
    calculations: {
      results: [],
      note: 'This topic has no numeric result. Any number needs a receipt from a pinned deterministic calculator.',
    },
    readiness: readiness(`${toolName}:${topic.topic}`),
    integrity: { all_evidence_verified: problems.length === 0, problems },
    answer_contract: ANSWER_CONTRACT,
    disclaimer:
      'Public-source decision support, not legal or tax advice and not an official ED or IRS tool. Pending items are not readiness claims.',
  };
}
