// Drives the Web-standard handler (the serverless entry point) in its own process, so the
// egress guard it installs cannot affect other tests. Prints one JSON result line.
const { handle, WEB_LIMITS } = await import('../../dist/web.js');
const H = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', 'x-real-ip': '203.0.113.7' };
const post = (body, headers = H) => handle(new Request('https://h.test/mcp', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const call = (id, name, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const out = { limits: WEB_LIMITS };
let r = await handle(new Request('https://h.test/healthz'));
out.health = { status: r.status, body: await r.json() };
r = await handle(new Request('https://h.test/'));
out.index = await r.json();
r = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
out.init = (await r.json()).result.serverInfo;
r = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
out.tools = (await r.json()).result.tools.map((t) => t.name).sort();
r = await post(call(3, 'irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement', ack_status: 'Partially Accepted', transmission_type: 'O', rejected_content: 'information_returns_only' }));
out.irsFindings = JSON.parse((await r.json()).result.content[0].text).findings.length;
r = await post(call(4, 'fsa_trace', { topic: 'fsa.cod-50e-rollout', award_year: '2026-27', document_kind: 'unsolicited_response' }));
out.fsaFindings = JSON.parse((await r.json()).result.content[0].text).findings.length;
r = await post(call(5, 'irs_trace', { topic: 'irs.iris-a2a-correction-vs-replacement', notes: process.env.CANARY }));
out.canaryEchoed = (await r.text()).includes(process.env.CANARY);
out.headers = { cors: r.headers.get('access-control-allow-origin'), cache: r.headers.get('cache-control'), nosniff: r.headers.get('x-content-type-options') };
out.get405 = (await handle(new Request('https://h.test/mcp'))).status;
out.notFound = (await handle(new Request('https://h.test/other'))).status;
out.options = (await handle(new Request('https://h.test/mcp', { method: 'OPTIONS' }))).status;
out.wrongType = (await post('{}', { 'content-type': 'text/plain' })).status;
out.tooLarge = (await post('x'.repeat(70000))).status;
out.parseError = (await post('{bad')).status;
try {
  await fetch('https://example.com/');
  out.fetch = 'ALLOWED';
} catch (e) {
  out.fetch = e.name;
}
const statuses = [];
for (let i = 0; i < 45; i++) statuses.push((await post('{bad', { ...H, 'x-real-ip': '198.51.100.9' })).status);
out.rate = { first: statuses[0], last: statuses.at(-1) };
process.stdout.write(JSON.stringify(out) + '\n');
