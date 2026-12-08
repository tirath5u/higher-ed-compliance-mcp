// The network block is an in-process guard (Node 24's permission model has no network
// scope). Every network entry point is refused under the server's own sandbox flags.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT } from './helpers.js';

describe('egress guard', () => {
  it('refuses every network entry point, including UDP, HTTP/2 and DNS resolvers', () => {
    const r = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${ROOT}`, join(ROOT, 'test/fixtures/probe-egress.mjs')], { encoding: 'utf8', timeout: 20000 });
    const out = JSON.parse(r.stdout);
    expect(Object.keys(out).length).toBe(13);
    for (const [name, v] of Object.entries(out)) expect(v, name).toBe('EgressBlockedError');
  });
});
