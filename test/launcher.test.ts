import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ROOT, canary } from './helpers.js';

const SHIM = join(ROOT, 'scripts/with-user-env.mjs');
const PRINT = join(ROOT, 'test/fixtures/print-env-names.mjs');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
let dir: string;
let fixture: string;
const dummyA = canary();
const dummyB = canary();

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'hecm-shim-'));
  fixture = join(dir, 'user-env.json');
  writeFileSync(fixture, JSON.stringify({ HECM_DUMMY_KEY_A: dummyA, HECM_DUMMY_KEY_B: dummyB }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('with-user-env launch shim (dummy values only)', () => {
  it('passes only the named variables, never prints values, and drops everything else', () => {
    const r = spawnSync(process.execPath, [SHIM, '--vars', 'HECM_DUMMY_KEY_A', '--source', `fixture:${fixture}`, '--', process.execPath, PRINT, 'HECM_DUMMY_KEY_A', 'HECM_DUMMY_KEY_B'], {
      encoding: 'utf8',
      env: { ...process.env, HECM_DUMMY_OTHER: canary() },
    });
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.HECM_DUMMY_KEY_A).toBe(sha(dummyA));
    expect(out.HECM_DUMMY_KEY_B).toBeNull();
    expect(out.__has_unrequested).toEqual([]);
    expect(r.stdout + r.stderr).not.toContain(dummyA);
    expect(r.stdout + r.stderr).not.toContain(dummyB);
  });

  it('prefers an already-set process variable over the user store', () => {
    const own = canary();
    const r = spawnSync(process.execPath, [SHIM, '--vars', 'HECM_DUMMY_KEY_A', '--source', `fixture:${fixture}`, '--', process.execPath, PRINT, 'HECM_DUMMY_KEY_A'], {
      encoding: 'utf8',
      env: { ...process.env, HECM_DUMMY_KEY_A: own },
    });
    expect(JSON.parse(r.stdout).HECM_DUMMY_KEY_A).toBe(sha(own));
  });

  it('fails closed and names (not reveals) a missing variable', () => {
    const r = spawnSync(process.execPath, [SHIM, '--vars', 'HECM_DUMMY_MISSING', '--source', `fixture:${fixture}`, '--', process.execPath, PRINT], { encoding: 'utf8' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('HECM_DUMMY_MISSING');
  });

  it('rejects malformed variable names', () => {
    const r = spawnSync(process.execPath, [SHIM, '--vars', 'bad name;rm', '--', process.execPath, PRINT], { encoding: 'utf8' });
    expect(r.status).toBe(2);
  });
});
