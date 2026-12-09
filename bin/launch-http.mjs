#!/usr/bin/env node
// Launches the hosted (Streamable HTTP) server under the same Node permission model as
// bin/launch.mjs: read access to this package only, no writes, no child processes, no workers.
// It passes on only the listening port and the two hosting settings; it takes no secrets.
//   PORT                    port to listen on (default 8080)
//   HECM_CLIENT_IP_HEADER   proxy header holding the client address, for rate limiting only
//   HECM_RATE_PER_MINUTE    requests per client per minute (default 60)
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'));
const args = ['--permission', `--allow-fs-read=${root}`, '--disable-warning=ExperimentalWarning', join(root, 'dist', 'http.js')];
const keep = ['SystemRoot', 'SYSTEMROOT', 'windir', 'PATH', 'Path', 'TEMP', 'TMP', 'PORT', 'HECM_CLIENT_IP_HEADER', 'HECM_RATE_PER_MINUTE'];
// Live discovery is opt-in (HECM_DISCOVERY=on). Only then is the GovInfo key passed through,
// and it is used only for requests to api.govinfo.gov.
if (process.env.HECM_DISCOVERY === 'on') keep.push('HECM_DISCOVERY', 'GOVINFO_API_KEY');
const env = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]));
const child = spawn(process.execPath, args, { stdio: 'inherit', env });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
