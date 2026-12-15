#!/usr/bin/env node
// Independent release check. Run at the tag (git checkout <tag>, npm ci, npm run build):
//   node scripts/verify-release.mjs [--assets <dir with tarball, SHA256SUMS.txt>]
// Proves: the tag commit adds only receipts and the status file on top of the tested
// commit; every receipt passed on a clean tree at that commit; recorded hashes match
// the tagged sources, crosswalk and receipts; and (with --assets) the uploaded tarball
// matches SHA256SUMS, every file in it equals the same file built from this tag, its
// runtime dependencies are bundled, and both tool calls pass when run from it.
// The printed JSON names the tarball SHA-256 it verified.
import { readFileSync, readdirSync, mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname, relative, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const checks = [];
const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail: String(detail) });

const head = git('rev-parse', 'HEAD');
const tag = (() => { try { return git('describe', '--tags', '--exact-match', 'HEAD'); } catch { return null; } })();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const caps = JSON.parse(readFileSync(join(root, 'status/capabilities.json'), 'utf8')).capabilities;
const receipts = [...new Set(caps.map((c) => c.receipt).filter(Boolean))];

check('tag points at HEAD and matches package version', tag === `v${pkg.version}`, `tag=${tag} version=${pkg.version}`);
check('every capability has a tested receipt', caps.every((c) => c.tested && c.receipt && c.tested_commit), caps.map((c) => c.id).join(', '));
check('all capabilities cite the same receipt', receipts.length === 1, receipts.join(' '));

/** Reads a receipt reference "path#sha256:hash" and checks hash, pass, clean tree, version. */
function checkReceipt(ref, label) {
  const [file, hash] = String(ref ?? '').split('#sha256:');
  try {
    const body = readFileSync(join(root, file));
    check(`${label}: file hash matches status`, sha(body) === hash, `${file} ${hash}`);
    const r = JSON.parse(body.toString('utf8'));
    check(`${label}: passed with no failures or skips`, r.passed === true && r.totals?.failed === 0 && r.totals?.skipped === 0, JSON.stringify(r.totals));
    check(`${label}: ran on a clean working tree`, r.working_tree_clean === true);
    check(`${label}: version matches package`, r.version === pkg.version, r.version);
    return r;
  } catch (e) {
    check(`${label}: file readable`, false, String(e.message));
    return {};
  }
}

const receipt = checkReceipt(receipts[0], 'primary receipt');
const tested = receipt.commit;
check('status tested_commit equals receipt commit', caps.every((c) => c.tested_commit === tested), tested);

// Platform receipts: each listed platform has its own passing receipt for the same commit.
const platformRefs = new Map();
for (const c of caps) for (const pr of c.platform_receipts ?? []) platformRefs.set(pr.platform, pr.receipt);
for (const [platform, ref] of platformRefs) {
  const r = checkReceipt(ref, `${platform} receipt`);
  check(`${platform} receipt is for the tested commit`, r.commit === tested, r.commit);
  check(`${platform} receipt platform matches`, String(r.platform ?? '').startsWith(platform), r.platform);
}

let parentOk = false;
let changed = [];
try {
  parentOk = git('rev-parse', 'HEAD^') === tested;
  changed = git('diff', '--name-only', tested, 'HEAD').split('\n').filter(Boolean);
} catch {}
check('tag commit is the direct child of the tested commit', parentOk, `HEAD^ vs ${tested}`);
const allowed = (f) => f === 'status/capabilities.json' || /^receipts\/test-receipt-[^/]+\.json$/.test(f);
check('tag commit changes only the status file and receipts', changed.length > 0 && changed.every(allowed), changed.join(', '));
check('source manifest hash matches receipt', sha(readFileSync(join(root, 'sources/manifest.json'))) === receipt.source_manifest_sha256);
check('FSA crosswalk hash matches receipt', sha(readFileSync(join(root, 'crosswalk/fsa/cod-50e-rollout.yaml'))) === receipt.crosswalk_sha256?.fsa);
check('FSA loan limit exception crosswalk hash matches receipt', sha(readFileSync(join(root, 'crosswalk/fsa/loan-limit-exception.yaml'))) === receipt.crosswalk_sha256?.fsa_lle);
check('IRS crosswalk hash matches receipt', sha(readFileSync(join(root, 'crosswalk/irs/iris-a2a-correction-replacement.yaml'))) === receipt.crosswalk_sha256?.irs);

let tarball = null;
let smoke = null;
let smokeDep = null;
const ai = process.argv.indexOf('--assets');
if (ai > 0) {
  const dir = process.argv[ai + 1];
  const sums = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n').map((l) => l.trim().split(/\s+\*?/));
  for (const [h, f] of sums) {
    // This script's own output is hashed after it is written; check it only when present.
    if (f === 'verify-release.json' && !existsSync(join(dir, f))) continue;
    check(`asset hash ${f}`, existsSync(join(dir, f)) && sha(readFileSync(join(dir, f))) === h, h);
  }
  const tgz = readdirSync(dir).find((f) => f.endsWith('.tgz'));
  const tgzHash = sha(readFileSync(join(dir, tgz)));
  tarball = { file: tgz, sha256: tgzHash };
  check('tarball listed in SHA256SUMS with this hash', sums.some(([h, f]) => f === tgz && h === tgzHash), `${tgz} ${tgzHash}`);
  check('tarball name matches the version', tgz === `${pkg.name}-${pkg.version}.tgz`, tgz);
  const tmp = mkdtempSync(join(tmpdir(), 'hecm-verify-'));
  try {
    // On Windows use the system bsdtar: GNU tar from Git Bash treats "C:" as a remote host.
    const winTar = process.env.SystemRoot ? join(process.env.SystemRoot, 'System32', 'tar.exe') : '';
    const tarBin = process.platform === 'win32' && existsSync(winTar) ? winTar : 'tar';
    execFileSync(tarBin, ['-xzf', join(dir, tgz), '-C', tmp]);
    const pkgDir = join(tmp, 'package');
    // Before the first receipt is recorded there is none to compare; the check fails instead of throwing.
    const [file, hash] = String(receipts[0] ?? '').split('#sha256:');
    check('tarball status file equals tagged status file', sha(readFileSync(join(pkgDir, 'status/capabilities.json'))) === sha(readFileSync(join(root, 'status/capabilities.json'))));
    check('tarball ships the receipt with the recorded hash', Boolean(file) && existsSync(join(pkgDir, file)) && sha(readFileSync(join(pkgDir, file))) === hash, file || 'no receipt recorded');
    check('tarball version matches', JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version === pkg.version);

    // Bind the uploaded artifact to this tag: every file in it equals the file built here
    // (tracked files, dist from npm run build, node_modules from npm ci of the lockfile).
    const files = [];
    const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
    walk(pkgDir);
    const mismatched = files.map((p) => relative(pkgDir, p)).filter((rel) => {
      const local = join(root, rel);
      return !existsSync(local) || sha(readFileSync(local)) !== sha(readFileSync(join(pkgDir, rel)));
    });
    check('every tarball file equals the same file built from this tag', mismatched.length === 0, `${files.length} files, ${mismatched.length} differ${mismatched.length ? ': ' + mismatched.slice(0, 5).join(', ') : ''}`);
    for (const dep of Object.keys(pkg.dependencies ?? {})) check(`tarball bundles ${dep}`, existsSync(join(pkgDir, 'node_modules', ...dep.split('/'), 'package.json')));

    // Both tool calls, from the uploaded artifact itself (unpacked layout, no npm install).
    const r = spawnSync(process.execPath, [join(root, 'scripts/smoke-artifact.mjs'), '--unpacked', pkgDir], { encoding: 'utf8', timeout: 60000 });
    try { smoke = JSON.parse(r.stdout); } catch { smoke = { verified: false, error: (r.stderr || '').split('\n')[0] }; }
    check('MCP handshake and both tool calls pass from the uploaded tarball', r.status === 0 && smoke.verified === true, (smoke.checks ?? []).filter((c) => !c.ok).map((c) => c.name).join('; '));

    // The same tarball installed as an npm dependency, offline: the bundled tree is the whole install.
    const consumer = join(tmp, 'consumer');
    mkdirSync(consumer);
    writeFileSync(join(consumer, 'package.json'), JSON.stringify({ name: 'consumer', version: '1.0.0', private: true }));
    // npm runs through the shell on Windows, which splits an argument containing spaces,
    // so the tarball is copied into the consumer folder and installed by its file name, which has none.
    copyFileSync(resolve(dir, tgz), join(consumer, tgz));
    check('tarball copy for the dependency install has the verified hash', sha(readFileSync(join(consumer, tgz))) === tgzHash);
    const npm = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', `./${tgz}`, '--ignore-scripts', '--offline', '--no-audit', '--no-fund'], { cwd: consumer, encoding: 'utf8', timeout: 180000, shell: process.platform === 'win32' });
    check('tarball installs as an npm dependency offline', npm.status === 0, (npm.stderr || '').trim().split('\n')[0] ?? '');
    const d = spawnSync(process.execPath, [join(root, 'scripts/smoke-artifact.mjs'), '--dependency', consumer], { encoding: 'utf8', timeout: 60000 });
    try { smokeDep = JSON.parse(d.stdout); } catch { smokeDep = { verified: false, error: (d.stderr || '').split('\n')[0] }; }
    check('MCP handshake and both tool calls pass from the uploaded tarball installed as a dependency', d.status === 0 && smokeDep.verified === true, (smokeDep.checks ?? []).filter((c) => !c.ok).map((c) => c.name).join('; '));
  } catch (e) {
    // Any unexpected failure (an unpack or file error) is reported as a failed check, so the
    // report is still printed instead of the process exiting with empty output.
    check('asset checks ran to completion', false, String(e?.code ?? e?.name ?? 'error') + ': ' + String(e?.message ?? '').split('\n')[0]);
  } finally {
    // Windows can hold a just-exited child's files briefly; cleanup retries and never masks the report.
    try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
}

// The report is published as a release asset: local paths become placeholders, longest first,
// in every form they can take in JSON (as written, forward slashes, escaped backslashes).
const LOCAL = [[root, '<checkout>'], [tmpdir(), '<tmp>'], [homedir(), '<home>']];
if (ai > 0) LOCAL.push([resolve(process.argv[ai + 1]), '<assets>']);
const forms = (p) => [...new Set([p, p.replace(/\\/g, '/'), JSON.stringify(p).slice(1, -1)])];
const redact = (text) => {
  for (const [p, label] of LOCAL.sort((a, b) => b[0].length - a[0].length)) for (const x of forms(p)) text = text.split(x).join(label);
  return text;
};
const report = () => JSON.stringify({ verified: checks.every((c) => c.ok), tag, tag_commit: head, tested_commit: tested, receipt: receipts[0] ?? null, platform_receipts: Object.fromEntries(platformRefs), tarball, artifact_smoke: smoke && { layout: smoke.layout, verified: smoke.verified, checks: smoke.checks }, artifact_smoke_dependency: smokeDep && { layout: smokeDep.layout, verified: smokeDep.verified, checks: smokeDep.checks }, checks }, null, 2);
const leftover = (text) => [homedir(), tmpdir()].some((p) => forms(p).some((x) => text.includes(x)));
check('report names no local path', !leftover(redact(report())));
const ok = checks.every((c) => c.ok);
console.log(redact(report()));
process.exit(ok ? 0 : 1);
