import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { buildPacket } from '../dist/resolver.js';
import { loadSources, locateQuote } from '../dist/sources.js';
import { loadTopics } from '../dist/crosswalk.js';
import { ROOT } from './helpers.js';

describe('evidence integrity', () => {
  it('every snapshot and extracted text matches its manifest hash', () => {
    const m = JSON.parse(readFileSync(join(ROOT, 'sources/manifest.json'), 'utf8'));
    for (const s of m.sources) {
      const snap = readFileSync(join(ROOT, 'sources/snapshots', s.file));
      expect(createHash('sha256').update(snap).digest('hex'), s.id).toBe(s.sha256);
    }
    for (const src of loadSources().values()) expect(src.verified, src.meta.id).toBe(true);
  });

  it('every quote in every topic is found verbatim in its hashed source', () => {
    for (const t of loadTopics().values()) {
      const tool = t.profile === 'fsa' ? 'fsa_trace' : 'irs_trace';
      const p = buildPacket(tool, { topic: t.topic } as never);
      expect(p.integrity.problems, t.topic).toEqual([]);
      for (const f of p.findings) for (const e of f.evidence) expect(e.verified, `${f.id} ${e.quote.slice(0, 40)}`).toBe(true);
    }
  });

  it('a tampered or unknown quote is reported as not found', () => {
    const src = loadSources().get('irs.p5718')!;
    expect(locateQuote(src, 'treated as filed on the original transmission received date').found).toBe(true);
    expect(locateQuote(src, 'treated as filed on the replacement received date always').found).toBe(false);
  });

  it('a declared section is rejected when its body heading does not precede the quote', () => {
    const src = loadSources().get('irs.p5718')!;
    const q = 'Do not file an original again, as this may result in duplicate reporting.';
    expect(locateQuote(src, q, 'Sec. 6.1').found).toBe(true);
    expect(locateQuote(src, q, 'Sec. 6.5.3').found).toBe(false);
  });

  it('an unverified source withholds the finding and the determination', () => {
    const src = loadSources().get('irs.p5718')!;
    const saved = src.verified;
    src.verified = false;
    src.problem = 'snapshot hash does not match manifest';
    try {
      const p = buildPacket('irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement', ack_status: 'Rejected', transmission_type: 'O', rejection_stage: 'business_rule', rejected_content: 'information_returns_only' } as never);
      expect(p.integrity.all_evidence_verified).toBe(false);
      expect(p.determination?.outcome).toBe('withheld');
      expect(p.findings.find((f: any) => f.id === 'REP-2')!.status).toBe('source_unavailable');
    } finally {
      src.verified = saved;
      src.problem = undefined;
    }
  });

  it('packet version matches package.json', async () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const { SERVER_VERSION } = await import('../dist/version.js');
    expect(SERVER_VERSION).toBe(pkg.version);
  });
});
