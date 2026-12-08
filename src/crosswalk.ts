import { readFileSync, readdirSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { pkgPath } from './paths.js';

export const LinkStatus = z.enum(['supported', 'conflicting', 'inapplicable', 'source_unavailable', 'pending_publication']);
export type LinkStatus = z.infer<typeof LinkStatus>;
export const Layer = z.enum(['schema_syntax', 'operational_rule', 'legal_authority']);
export const Label = z.enum(['Verified', 'Inferred', 'Pending ED', 'Pending IRS', 'Secondary']);

const Cond = z.record(z.string(), z.array(z.string()));
export type Cond = z.infer<typeof Cond>;

const Evidence = z
  .object({ source: z.string(), quote: z.string().min(1), section: z.string().optional(), occurrence: z.number().int().min(1).optional() })
  .strict();

const Finding = z
  .object({
    id: z.string(),
    layer: Layer,
    label: Label,
    status: LinkStatus,
    claim: z.string(),
    /** All keys must match; or any_of: a list of such maps, one of which must match. */
    applies_when: z.union([Cond, z.object({ any_of: z.array(Cond).min(2) }).strict()]).default({}),
    applicability: z.string(),
    effective: z.string(),
    evidence: z.array(Evidence).min(1),
  })
  .strict();

/** when: the condition, rendered as "If <when>, <text>"; required when a finding is conditional. */
const AnswerPart = z.object({ text: z.string().min(1), findings: z.array(z.string()).min(1), when: z.string().optional() }).strict();

const ChainLink = z.object({ level: z.string(), status: LinkStatus, note: z.string() }).strict();
const Edge = z
  .object({ from: z.string(), to: z.string(), relation: z.string(), status: LinkStatus, finding: z.string() })
  .strict();
const Conflict = z
  .object({ id: z.string(), kind: z.string(), summary: z.string(), resolution: z.string(), findings: z.array(z.string()) })
  .strict();
const Unknown = z.object({ id: z.string(), text: z.string(), status: LinkStatus }).strict();

export const Topic = z
  .object({
    topic: z.string(),
    profile: z.enum(['fsa', 'irs']),
    title: z.string(),
    as_of: z.string(),
    scope: z.record(z.string(), z.unknown()),
    /** Each statement names the findings it rests on, so it can inherit their status. */
    short_answer: z.array(AnswerPart).min(1),
    findings: z.array(Finding).min(1),
    authority_chain: z.array(ChainLink).min(1),
    ripple: z.array(Edge).default([]),
    conflicts: z.array(Conflict).default([]),
    unknowns: z.array(Unknown).default([]),
  })
  .strict();
export type Topic = z.infer<typeof Topic>;
export type Finding = z.infer<typeof Finding>;

let cache: Map<string, Topic> | undefined;

export function loadTopics(): Map<string, Topic> {
  if (cache) return cache;
  const map = new Map<string, Topic>();
  for (const profile of ['fsa', 'irs']) {
    const dir = pkgPath('crosswalk', profile);
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) {
      const t = Topic.parse(parse(readFileSync(`${dir}/${f}`, 'utf8')));
      if (t.profile !== profile) throw new Error(`${f}: profile ${t.profile} in ${profile} folder`);
      const ids = new Set<string>();
      for (const fi of t.findings) {
        if (ids.has(fi.id)) throw new Error(`${f}: duplicate finding ${fi.id}`);
        ids.add(fi.id);
      }
      for (const p of t.short_answer) for (const id of p.findings) if (!ids.has(id)) throw new Error(`${f}: short answer cites unknown finding ${id}`);
      const conditional = new Set(t.findings.filter((x) => Object.keys(x.applies_when).length).map((x) => x.id));
      for (const p of t.short_answer) if (!p.when && p.findings.some((id) => conditional.has(id))) throw new Error(`${f}: short answer statement on a conditional finding needs "when": ${p.text.slice(0, 40)}`);
      for (const e of t.ripple) if (!ids.has(e.finding)) throw new Error(`${f}: ripple edge cites unknown finding ${e.finding}`);
      for (const c of t.conflicts) for (const id of c.findings) if (!ids.has(id)) throw new Error(`${f}: conflict cites unknown finding ${id}`);
      map.set(t.topic, t);
    }
  }
  cache = map;
  return map;
}
