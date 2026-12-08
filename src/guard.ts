import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import dgram from 'node:dgram';
import http2 from 'node:http2';
import { syncBuiltinESMExports } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runtime egress allowlist. The server serves only bundled, hash-verified snapshots,
 * so the allowlist is empty: any outbound connection or DNS lookup throws.
 * This is an in-process guard. The Node permission model has no network scope in
 * Node 24, so network blocking is done here, in code, and is best-effort: for a hard
 * guarantee, run the server with no network at the OS or container level.
 */
export const RUNTIME_EGRESS_ALLOWLIST: readonly string[] = [];

export class EgressBlockedError extends Error {
  constructor(target: string) {
    super(`egress blocked: ${target} is not on the runtime allowlist`);
    this.name = 'EgressBlockedError';
  }
}

function hostOf(args: unknown[]): string {
  const a = args[0];
  if (typeof a === 'string') {
    try {
      return new URL(a).hostname;
    } catch {
      return a;
    }
  }
  if (a instanceof URL) return a.hostname;
  if (a && typeof a === 'object') {
    const o = a as { host?: string; hostname?: string; path?: string };
    return o.hostname ?? o.host ?? o.path ?? 'unknown';
  }
  if (typeof a === 'number') return String(args[1] ?? 'localhost');
  return 'unknown';
}

let installed = false;

export function installEgressGuard(allow: readonly string[] = RUNTIME_EGRESS_ALLOWLIST): void {
  if (installed) return;
  installed = true;
  const check = (target: string) => {
    if (!allow.includes(target)) throw new EgressBlockedError(target);
  };
  const wrap = <T extends (...a: any[]) => any>(orig: T): T =>
    function (this: unknown, ...args: any[]) {
      check(hostOf(args));
      return orig.apply(this, args);
    } as T;
  (net as any).connect = wrap(net.connect);
  (net as any).createConnection = wrap(net.createConnection);
  const sockConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
    check(hostOf(args));
    return (sockConnect as any).apply(this, args);
  } as any;
  (tls as any).connect = wrap(tls.connect);
  for (const mod of [http, https] as any[]) {
    mod.request = wrap(mod.request);
    mod.get = wrap(mod.get);
  }
  (dns as any).lookup = wrap(dns.lookup);
  (dns.promises as any).lookup = wrap(dns.promises.lookup);
  // Every resolver entry point, callback and promise forms, module functions and Resolver classes.
  const resolverNames = (o: object) => Object.getOwnPropertyNames(o).filter((k) => /^(resolve|reverse|lookupService)/.test(k) && typeof (o as any)[k] === 'function');
  for (const target of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype] as any[]) {
    for (const k of resolverNames(target)) target[k] = wrap(target[k]);
  }
  // UDP and HTTP/2 have no allowlisted use: any socket or session is refused.
  (dgram as any).createSocket = function () {
    throw new EgressBlockedError('udp socket');
  };
  (http2 as any).connect = wrap(http2.connect);
  // ES module imports of built-ins hold their own export bindings; sync them with the patches.
  syncBuiltinESMExports();
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    check(hostOf([typeof input === 'object' && 'url' in input ? input.url : input]));
    return origFetch(input, init);
  }) as typeof fetch;
}

export interface SandboxReport {
  permission_model: boolean;
  private_read_denied: boolean;
  write_denied: boolean;
  child_process_denied: boolean;
  worker_denied: boolean;
}

/** Checks the Node permission model is active and confines the process. */
export function sandboxReport(): SandboxReport {
  const p = (process as any).permission as { has(scope: string, ref?: string): boolean } | undefined;
  if (!p) return { permission_model: false, private_read_denied: false, write_denied: false, child_process_denied: false, worker_denied: false };
  const privateProbes = [homedir(), join(homedir(), '.ssh'), join(homedir(), 'Documents'), tmpdir()];
  return {
    permission_model: true,
    private_read_denied: privateProbes.every((d) => !p.has('fs.read', d)),
    write_denied: !p.has('fs.write'),
    child_process_denied: !p.has('child'),
    worker_denied: !p.has('worker'),
  };
}

export function sandboxOk(r: SandboxReport): boolean {
  return r.permission_model && r.private_read_denied && r.write_denied && r.child_process_denied && r.worker_denied;
}
