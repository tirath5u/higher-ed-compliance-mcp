// With live discovery on, the guard must still refuse every host that is not an official
// source host. Runs under the server's sandbox flags; makes no successful connection.
process.env.HECM_DISCOVERY = 'on';
const { egressAllowlist } = await import('../../dist/discovery/tools.js');
const { installEgressGuard } = await import('../../dist/guard.js');
installEgressGuard(egressAllowlist());
const net = await import('node:net');
const dns = await import('node:dns');
const out = { allowlist: egressAllowlist() };
const attempt = async (name, fn) => {
  try {
    await fn();
    out[name] = 'ALLOWED';
  } catch (e) {
    out[name] = e.name;
  }
};
await attempt('fetch_other_host', () => fetch('https://example.com/'));
await attempt('fetch_lookalike_host', () => fetch('https://www.irs.gov.example.com/'));
await attempt('net_other_host', () => new Promise((res, rej) => { try { const s = net.connect(443, 'example.com'); s.on('error', rej); s.on('connect', () => { s.destroy(); res(); }); } catch (e) { rej(e); } }));
await attempt('dns_other_host', () => dns.promises.lookup('example.com'));
process.stdout.write(JSON.stringify(out));
