import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ROOT, canary } from './helpers.js';

const GATE = join(ROOT, 'scripts/privacy-gate.mjs');
const run = (dir: string, env: Record<string, string> = {}) => spawnSync(process.execPath, [GATE, dir], { encoding: 'utf8', env: { ...process.env, ...env } });

describe('privacy gate', () => {
  it('passes on this repository', () => {
    const r = run(ROOT);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('fails on each planted private marker without printing it', () => {
    const plants: [string, string][] = [
      ['user-profile-path', ['C:', 'Users', 'someone', 'notes.md'].join('\\')],
      ['user-profile-path', JSON.stringify(['C:', 'Users', 'someone', 'notes.md'].join('\\'))],
      ['user-profile-path', ' ' + ['', 'Users', 'someone', 'notes.md'].join('/')],
      ['user-profile-path', ' ' + ['', 'home', 'someone', 'notes.md'].join('/')],
      ['checkout-parent-path', join(dirname(ROOT), 'notes.md')],
      ['test-canary', canary()],
      ['non-government-email', ['someone', 'example.com'].join('@')],
    ];
    for (const [rule, text] of plants) {
      const d = mkdtempSync(join(tmpdir(), 'hecm-gate-'));
      try {
        writeFileSync(join(d, 'leak.txt'), `public text ${text} more text`);
        const r = run(d);
        expect(r.status, `${rule} ${text}`).toBe(1);
        expect(r.stderr, rule).toContain(rule);
        expect(r.stderr).not.toContain(text);
      } finally {
        rmSync(d, { recursive: true, force: true });
      }
    }
  });

  it('reads extra markers from a local file and never prints them', () => {
    const d = mkdtempSync(join(tmpdir(), 'hecm-gate-'));
    try {
      const marker = ['private', 'marker', 'word'].join('-');
      writeFileSync(join(d, 'markers.txt'), `# comment\n${marker}\n`);
      writeFileSync(join(d, 'leak.txt'), `text ${marker} text`);
      const r = run(d, { HECM_PRIVACY_MARKERS_FILE: join(d, 'markers.txt') });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('leak.txt: local-marker');
      expect(r.stderr).not.toContain(`${marker} text`);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('a user name that is an ordinary word is matched only inside a path', () => {
    const d = mkdtempSync(join(tmpdir(), 'hecm-gate-'));
    try {
      const env = { HECM_PRIVACY_USERNAME: 'grant' };
      mkdirSync(join(d, 'sources', 'text'), { recursive: true });
      writeFileSync(join(d, 'sources', 'text', 'posting.txt'), 'Pell Grant awards and the grant amount');
      writeFileSync(join(d, 'README.md'), 'A grant is aid that does not have to be repaid.');
      expect(run(d, env).status).toBe(0);
      writeFileSync(join(d, 'notes.md'), ['', 'srv', 'grant', 'notes.md'].join('/'));
      const r = run(d, env);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('notes.md: current-user-path');
      expect(r.stderr).not.toContain('posting.txt');
      expect(r.stderr).not.toContain('README.md');
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('does not read compressed archives as text (their bytes can match a rule by chance)', () => {
    const d = mkdtempSync(join(tmpdir(), 'hecm-gate-'));
    try {
      writeFileSync(join(d, 'release.tgz'), `bytes ${['p', 'U.eO'].join('@')} bytes`);
      const r = run(d);
      expect(r.stderr).toBe('');
      expect(r.status).toBe(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('allows CI runner paths and the GitHub owner login', () => {
    const d = mkdtempSync(join(tmpdir(), 'hecm-gate-'));
    try {
      writeFileSync(join(d, 'ok.txt'), 'D:\\a\\repo\\repo and /home/runner/work/repo and C:\\Users\\runneradmin\\AppData and %USERPROFILE%\\.codex');
      expect(run(d).status).toBe(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('names nothing private in its own source or tests', () => {
    // The machine-specific values are read at run time, never written down.
    for (const f of ['scripts/privacy-gate.mjs', 'test/privacy-gate.test.ts']) {
      const text = readFileSync(join(ROOT, f), 'utf8');
      // Fragments, so this test does not itself contain the words it looks for.
      for (const w of [['my', 'ai'].join('-'), ['PM', '- '].join(' '), ['Chhatri', 'wala'].join('')]) expect(text.toLowerCase(), f).not.toContain(w.toLowerCase());
    }
  });
});
