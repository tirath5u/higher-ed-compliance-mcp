// Regression: the release tarball carries its whole runtime
// dependency tree, so installing means extracting only and SHA256SUMS covers every file.
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.js';

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

describe('regression: bundled, hash-pinned runtime dependencies', () => {
  it('bundles exactly the runtime dependencies, pinned to exact versions', () => {
    expect([...pkg.bundleDependencies].sort()).toEqual(Object.keys(pkg.dependencies).sort());
    for (const v of Object.values<string>(pkg.dependencies)) expect(v).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('the packed file list includes every runtime dependency and no dev dependency', () => {
    // npm pack --dry-run lists the tarball contents without writing it.
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const out = execFileSync(npm, ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'ignore'] });
    const [info] = JSON.parse(out);
    const paths: string[] = info.files.map((f: { path: string }) => f.path);
    for (const dep of Object.keys(pkg.dependencies)) expect(paths, dep).toContain(`node_modules/${dep}/package.json`);
    for (const dev of Object.keys(pkg.devDependencies)) expect(paths.some((p) => p.startsWith(`node_modules/${dev}/`)), dev).toBe(false);
    expect(paths.some((p) => p.startsWith('node_modules/.bin/'))).toBe(false);
    for (const must of ['bin/launch.mjs', 'dist/main.js', 'sources/manifest.json', 'status/capabilities.json']) expect(paths).toContain(must);
  }, 240000);

  it('keeps the bin, because both the unpacked and the npm-dependency layouts are supported', () => {
    expect(pkg.bin['higher-ed-compliance-mcp']).toBe('bin/launch.mjs');
    const install = readFileSync(join(ROOT, 'docs/INSTALL.md'), 'utf8');
    expect(install).toMatch(/npm install .*\.tgz/);
    expect(install).not.toMatch(/npm install --omit=dev/);
  });
});

describe('regression: the packed files are the committed bytes', () => {
  it('every shipped tracked file is byte-identical to its committed blob (no line-ending drift)', () => {
    // An earlier candidate shipped a CRLF LICENSE from a working copy whose blob is LF; verify-release caught it.
    const git = (args: string[], input?: string) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', input });
    const shipped = (f: string) => pkg.files.some((p: string) => f === p || f.startsWith(p.replace(/\/?$/, '/')) || (p.includes('*') && new RegExp('^' + p.replace(/\./g, '\.').replace(/\*/g, '[^/]*') + '$').test(f)));
    const index = git(['ls-files', '-s']).trim().split('\n').map((l) => { const [meta, path] = l.split('\t'); return { blob: meta!.split(' ')[1]!, path: path! }; });
    const files = index.filter((e) => shipped(e.path) || e.path === 'package.json');
    expect(files.length).toBeGreaterThan(20);
    const work = git(['hash-object', '--no-filters', '--stdin-paths'], files.map((e) => e.path).join('\n') + '\n').trim().split('\n');
    const drift = files.filter((e, i) => work[i] !== e.blob).map((e) => e.path);
    expect(drift).toEqual([]);
  });
});
