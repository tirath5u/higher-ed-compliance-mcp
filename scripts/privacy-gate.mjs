#!/usr/bin/env node
// Public-data gate. Fails if any scanned file contains private markers:
//   - a user profile path on Windows, macOS or Linux (any user name);
//   - the folder this checkout sits in, read at run time;
//   - the current OS user name when it appears inside a path, read at run time;
//   - any marker in the git-ignored file .privacy-markers.local next to package.json
//     (one regular expression per line, case-insensitive, # starts a comment), or in
//     the file named by HECM_PRIVACY_MARKERS_FILE;
//   - non-government email addresses, test canaries, and the literal value of any
//     configured credential (read from the environment in-process, never printed).
// No private value is written in this file. Findings name the rule and the file,
// never the matched text.
// Usage: node scripts/privacy-gate.mjs [dir] [--git]   (--git scans tracked files only)
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '.');
const gitOnly = process.argv.includes('--git');
const SKIP_DIRS = new Set(['node_modules', '.git', 'receipts']);
// Compressed archives are not read as text: their bytes can match a rule by chance (a
// packed tarball once matched the email rule on a CI runner). Scan an archive by
// unpacking it and running the gate on its contents, as the release tests do.
const ARCHIVE = /\.(tgz|gz|zip|tar|7z|bz2|xz)$/i;
const SECRET_NAMES = ['SCORECARD_API_KEY', 'REGULATIONS_GOV_API_KEY', 'CONGRESS_API_KEY', 'GOVINFO_API_KEY'];
// Service accounts on CI runners and containers are not private.
const SERVICE_ACCOUNTS = new Set(['runner', 'runneradmin', 'root', 'node', 'user', 'admin', 'administrator', 'vssadmin', 'ubuntu', 'docker']);

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Matches a path in any slash style, including the doubled backslashes of JSON.
const pathRe = (p) => new RegExp(p.split(/[\\/]+/).filter(Boolean).map(esc).join('[\\\\/]+'), 'i');

function runtimeRules() {
  const rules = [];
  const parent = dirname(repoRoot);
  if (parent.split(sep).filter(Boolean).length >= 2) rules.push({ id: 'checkout-parent-path', re: pathRe(parent) });
  // The OS user name is matched only inside a path (the profile-path rules above and below),
  // never as a bare word: a name can be an ordinary word that appears in public text. Put a
  // personal name in .privacy-markers.local to match it anywhere.
  let user = process.env.HECM_PRIVACY_USERNAME || '';
  if (!user) try { user = userInfo().username; } catch { user = process.env.USERNAME || process.env.USER || ''; }
  if (user.length >= 2 && !SERVICE_ACCOUNTS.has(user.toLowerCase())) rules.push({ id: 'current-user-path', re: new RegExp(`[\\\\/]${esc(user)}[\\\\/]`, 'i') });
  const local = process.env.HECM_PRIVACY_MARKERS_FILE || join(repoRoot, '.privacy-markers.local');
  if (existsSync(local)) {
    for (const line of readFileSync(local, 'utf8').split(/\r?\n/)) {
      const l = line.trim();
      if (l && !l.startsWith('#')) rules.push({ id: 'local-marker', re: new RegExp(l, 'i') });
    }
  }
  return rules;
}

const RULES = [
  // Any user's profile folder, so no user name has to be written here. Runner paths on CI are not profiles.
  { id: 'user-profile-path', re: /\b[A-Za-z]:(?:\\\\|\\|\/)+(?:Users|Documents and Settings)(?:\\\\|\\|\/)+(?!runneradmin\b|Public\b|Default\b)[^\\/\s"'`<>*%]+(?:\\|\/)/i },
  { id: 'user-profile-path', re: /(?:^|[\s"'`(=])\/(?:Users|home)\/(?!runner\b|Shared\b)[A-Za-z0-9._-]+\//im },
  ...runtimeRules(),
  { id: 'test-canary', re: /HECM-CANARY-[0-9a-f]{16}/ },
  { id: 'non-government-email', re: /[A-Za-z0-9._%+-]+@(?![A-Za-z0-9.-]*\.(gov|mil)\b)(?!users\.noreply\.github\.com\b)(?!anthropic\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
];

function listFiles() {
  if (gitOnly) {
    return execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((f) => f && !ARCHIVE.test(f)).map((f) => join(root, f));
  }
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(n)) walk(p);
      } else if (n !== '.privacy-markers.local' && !ARCHIVE.test(n)) out.push(p);
    }
  };
  walk(root);
  return out;
}

function userEnv(name) {
  if (process.env[name]) return process.env[name];
  if (process.platform !== 'win32') return undefined;
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(new RegExp(`^\\s*${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)$`, 'm'));
    return m ? m[1].trim() : undefined;
  } catch {
    return undefined;
  }
}
const secrets = SECRET_NAMES.map(userEnv).filter((v) => v && v.length >= 16);
const findings = [];
const files = listFiles();
// Contact addresses printed in official government PDFs, allowed only in the indexed text of
// those PDFs (for example the Department's TPD discharge servicer in the FAFSA guide).
const PUBLISHED_IN_OFFICIAL_PDFS = [['disabilityinformation', 'nelnet.net'].join('@')];
for (const f of files) {
  let text = readFileSync(f).toString('latin1');
  if (relative(root, f).split(sep).join('/').includes('sources/index/text/')) for (const a of PUBLISHED_IN_OFFICIAL_PDFS) text = text.split(a).join('');
  for (const r of RULES) if (r.re.test(text)) findings.push(`${relative(root, f)}: ${r.id}`);
  for (const s of secrets) if (text.includes(s)) findings.push(`${relative(root, f)}: credential-value`);
}
if (findings.length) {
  process.stderr.write(`privacy-gate: FAIL (${findings.length})\n${[...new Set(findings)].join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`privacy-gate: PASS (${files.length} files, ${RULES.length} rules, ${secrets.length} credential values checked)\n`);
