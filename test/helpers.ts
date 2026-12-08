import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const MAIN = join(ROOT, 'dist', 'main.js');
export const SANDBOX_FLAGS = ['--permission', `--allow-fs-read=${ROOT}`, '--disable-warning=ExperimentalWarning'];

/** Canary built at runtime so the full token never exists in a tracked file. */
export const canary = (): string => 'HECM' + '-CANARY-' + randomBytes(8).toString('hex');

export interface RpcResult {
  responses: any[];
  stderr: string;
  code: number | null;
}

/** Starts a server process, sends JSON-RPC messages, and collects responses. */
export function rpc(nodeArgs: string[], messages: object[], waitMs = 2500): Promise<RpcResult> {
  return new Promise((resolveP) => {
    const p = spawn(process.execPath, nodeArgs, { stdio: ['pipe', 'pipe', 'pipe'], env: { SystemRoot: process.env.SystemRoot ?? '', PATH: process.env.PATH ?? '' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const init = [
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ];
    for (const m of [...init, ...messages]) p.stdin.write(JSON.stringify(m) + '\n');
    const timer = setTimeout(() => p.stdin.end(), waitMs);
    p.on('exit', (code) => {
      clearTimeout(timer);
      const responses = out.trim() ? out.trim().split('\n').map((l) => JSON.parse(l)) : [];
      resolveP({ responses, stderr: err, code });
    });
  });
}

export const call = (id: number, name: string, args: unknown) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
