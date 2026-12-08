#!/usr/bin/env node
// Zero-secret launch shim. Starts a pinned executable with ONLY the named
// credentials, reading any that are missing from the Windows User environment
// (HKCU\Environment). Values are never printed, logged or placed in arguments.
//
// Usage: node with-user-env.mjs --vars NAME[,NAME...] [--source registry|fixture:<json>] -- <command> [args...]
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BASE_ENV = ['SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'PATH', 'Path', 'PATHEXT', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH'];
const NAME_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

function fail(msg) {
  process.stderr.write(`with-user-env: ${msg}\n`);
  process.exit(2);
}

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
if (sep < 0 || sep === argv.length - 1) fail('usage: --vars NAME[,NAME] [--source registry|fixture:<json>] -- <command> [args]');
const opts = argv.slice(0, sep);
const [command, ...args] = argv.slice(sep + 1);
const vi = opts.indexOf('--vars');
const names = vi >= 0 ? String(opts[vi + 1] ?? '').split(',').filter(Boolean) : [];
for (const n of names) if (!NAME_RE.test(n)) fail(`invalid variable name: ${n}`);
const si = opts.indexOf('--source');
const source = si >= 0 ? String(opts[si + 1]) : 'registry';

function fromRegistry(name) {
  if (process.platform !== 'win32') return undefined;
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(new RegExp(`^\\s*${name}\\s+REG_(?:EXPAND_)?SZ\\s+(.*)$`, 'm'));
    return m ? m[1].trim() : undefined;
  } catch {
    return undefined;
  }
}

let fixture;
if (source.startsWith('fixture:')) fixture = JSON.parse(readFileSync(source.slice(8), 'utf8'));
else if (source !== 'registry') fail(`unknown source: ${source}`);

const env = {};
for (const k of BASE_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
const missing = [];
for (const n of names) {
  const v = process.env[n] ?? (fixture ? fixture[n] : fromRegistry(n));
  if (v === undefined || v === '') missing.push(n);
  else env[n] = v;
}
if (missing.length) fail(`missing required variable(s): ${missing.join(', ')}`);

const child = spawn(command, args, { stdio: 'inherit', env, shell: false, windowsHide: true });
child.on('error', (e) => fail(`could not start ${command}: ${e.code ?? 'error'}`));
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
