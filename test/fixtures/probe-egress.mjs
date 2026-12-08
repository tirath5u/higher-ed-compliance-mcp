// Runs under the server's --permission flags with the egress guard installed and tries
// every network entry point. Each one must be refused by the guard.
const { installEgressGuard } = await import('../../dist/guard.js');
installEgressGuard();
const result = {};
const attempt = async (name, fn) => {
  try {
    await fn();
    result[name] = 'ALLOWED';
  } catch (e) {
    result[name] = e.name;
  }
};
const net = await import('node:net');
const tls = await import('node:tls');
const http = await import('node:http');
const https = await import('node:https');
const http2 = await import('node:http2');
const dgram = await import('node:dgram');
const dns = await import('node:dns');
await attempt('fetch', () => fetch('https://example.com/'));
await attempt('net_connect', () => net.connect(443, 'example.com'));
await attempt('net_socket', () => new net.Socket().connect(443, 'example.com'));
await attempt('tls_connect', () => tls.connect(443, 'example.com'));
await attempt('http_get', () => http.get('http://example.com/'));
await attempt('https_request', () => https.request('https://example.com/'));
await attempt('http2_connect', () => http2.connect('https://example.com'));
await attempt('udp_socket', () => dgram.createSocket('udp4'));
await attempt('dns_lookup', () => dns.promises.lookup('example.com'));
await attempt('dns_resolve', () => dns.promises.resolve4('example.com'));
await attempt('dns_resolve_callback', () => dns.resolveTxt('example.com', () => {}));
await attempt('dns_resolver_class', () => new dns.promises.Resolver().resolve('example.com'));
await attempt('dns_reverse', () => dns.promises.reverse('1.1.1.1'));
process.stdout.write(JSON.stringify(result));
process.exit(0);
