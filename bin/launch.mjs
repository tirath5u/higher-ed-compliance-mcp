#!/usr/bin/env node
// Launches the server under the Node permission model: read access to this
// package only, no writes, no child processes, no workers. Takes no secrets unless live
// discovery is turned on, and then only the GovInfo key.
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'));
const args = ['--permission', `--allow-fs-read=${root}`, '--disable-warning=ExperimentalWarning', join(root, 'dist', 'main.js')];
// Minimal environment: nothing from the parent beyond what Node needs on this OS.
const keep = ['SystemRoot', 'SYSTEMROOT', 'windir', 'PATH', 'Path', 'TEMP', 'TMP'];
// Live discovery is opt-in (HECM_DISCOVERY=on). Only then is the GovInfo key passed through,
// and it is used only for requests to api.govinfo.gov.
if (process.env.HECM_DISCOVERY === 'on') keep.push('HECM_DISCOVERY', 'GOVINFO_API_KEY');
const env = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
const child = spawn(process.execPath, args, { stdio: 'inherit', env });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
