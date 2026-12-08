import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPacket } from '../dist/resolver.js';
import { ROOT } from './helpers.js';

const caps = JSON.parse(readFileSync(join(ROOT, 'status/capabilities.json'), 'utf8')).capabilities;
const packetFor = (id: string) =>
  id.startsWith('fsa_trace')
    ? buildPacket('fsa_trace', { topic: 'fsa.cod-50e-rollout' } as never)
    : buildPacket('irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement' } as never);

describe('runtime readiness is consistent with the status file and receipt', () => {
  for (const c of caps) {
    it(`${c.id}: tested state carries a commit and a verifiable receipt`, () => {
      const r = packetFor(c.id).readiness as any;
      expect(r.id).toBe(c.id);
      expect(r.planned).not.toBeNull();
      expect(r.source_verified).not.toBeNull();
      if (c.tested) {
        // Tagged tree: every tested claim must be backed by a bundled, passing receipt for that commit.
        expect(r.tested_commit).toMatch(/^[0-9a-f]{40}$/);
        expect(r.receipt).toMatch(/#sha256:[0-9a-f]{64}$/);
        expect(r.receipt_verified).toBe(true);
      } else {
        // Code commit before the receipt exists: no readiness claim at all.
        expect(r.receipt).toBeNull();
        expect(r.receipt_verified).toBe(false);
        expect(r.candidate).toBeNull();
      }
    });
  }
});

describe('regression: readiness exposes a versioned receipt reference and explicit unknowns', () => {
  for (const c of caps) {
    it(`${c.id}: receipt_ref, platforms and clients`, () => {
      const r = packetFor(c.id).readiness as any;
      if (c.tested) {
        expect(r.receipt_ref.verified).toBe(true);
        expect(r.receipt_ref.version).toBe(c.tested_version);
        expect(r.receipt_ref.commit).toBe(c.tested_commit);
        expect(`${r.receipt_ref.path}#sha256:${r.receipt_ref.sha256}`).toBe(c.receipt);
        expect(r.platforms[r.receipt_ref.platform].state).toBe('tested');
      } else {
        expect(r.receipt_ref).toBeNull();
        for (const p of Object.values<any>(r.platforms)) expect(p.state).toBe('unknown');
      }
      // A platform is "tested" only with its own verified bundled receipt.
      const listed = new Set((c.platform_receipts ?? []).map((p: any) => p.platform));
      for (const [name, p] of Object.entries<any>(r.platforms)) if (!listed.has(name) && name !== r.receipt_ref?.platform) expect(p.state, name).toBe('unknown');
      for (const cl of Object.values<any>(r.clients)) expect(cl).toEqual({ state: 'unknown', receipt: null });
      expect(r.artifact_binding).toMatch(/verify-release\.json/);
    });
  }
});
