// Runs the issue #2 golden scenarios through the real stdio MCP server (bin/launch.mjs,
// sandboxed) with live discovery on, and prints every call and result as JSON.
// Usage: node scripts/discovery-demo.mjs [calls.json]   (default: the built-in scenarios)
// Needs network access to the official hosts. GovInfo calls need GOVINFO_API_KEY.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const SCENARIOS = [
  { list: true },
  { name: "describe_public_sources", arguments: {} },
  // 1. COD field: XSD evidence in two schema versions, and the Tech Ref posting for the award year
  { name: "get_public_source", arguments: { source: "bundled_snapshots", ref: "fsa.cod-xsd-50e", terms: ["enrollmentintensity"], max_passages: 1 } },
  { name: "get_public_source", arguments: { source: "bundled_snapshots", ref: "fsa.cod-xsd-50d", terms: ["enrollmentintensity"], max_passages: 1 } },
  { name: "search_public_sources", arguments: { source: "fsa_technical_references", terms: ["cod technical reference"], award_year: "2026-27", limit: 3 } },
  { name: "search_public_sources", arguments: { source: "fsa_technical_references", terms: ["cod reject edit 150"], award_year: "2026-27", limit: 3 } },
  { name: "get_public_source", arguments: { source: "fsa_technical_references", ref: "index/cod-2627-vol2", terms: ["cod reject edit 150"], max_passages: 2 } },
  // 2. Award-year FAFSA/ISIR: Handbook chapter and the FAFSA Specifications Guide posting
  { name: "search_public_sources", arguments: { source: "fsa_handbook", terms: ["isir"], award_year: "2026-27", limit: 3 } },
  { name: "get_public_source", arguments: { source: "fsa_handbook", ref: "knowledge-center/fsa-handbook/2026-2027/application-and-verification-guide/ch1-application-process-fafsa-isir", terms: ["isir", "correction"], max_passages: 2 } },
  { name: "search_public_sources", arguments: { source: "fsa_application_processing", terms: ["2026-27 isir reject codes"], limit: 3 } },
  { name: "get_public_source", arguments: { source: "fsa_application_processing", ref: "index/fsg-2627-vol5", terms: ["isir reject codes"], max_passages: 3 } },
  { name: "get_public_source", arguments: { source: "fsa_application_processing", ref: "index/fsg-2627-vol5", terms: ["reject 23"], max_passages: 1 } },
  { name: "search_public_sources", arguments: { source: "fsa_application_processing", terms: ["fafsa specifications guide"], award_year: "2026-27", limit: 3 } },
  // 3. Recent FSA announcements
  { name: "whats_new_public_sources", arguments: { sources: ["fsa_announcements", "fsa_dear_colleague_letters", "federal_register", "ecfr"], since: "2026-12-01", limit_per_source: 5 } },
  // 4. Federal Register final rule, its proposed rule, and the eCFR text it produced (current and historical)
  { name: "search_public_sources", arguments: { source: "federal_register", terms: ["direct loan"], document_type: "final_rule", date_from: "2026-01-01", limit: 3 } },
  { name: "get_public_source", arguments: { source: "federal_register", ref: "2026-08556", terms: ["loan limits", "graduate"], max_passages: 2 } },
  { name: "get_public_source", arguments: { source: "federal_register", ref: "2026-01912", terms: ["loan limits", "graduate"], max_passages: 1 } },
  { name: "get_public_source", arguments: { source: "ecfr", ref: "34 CFR 685.203", terms: ["graduate", "professional", "aggregate limit"], max_passages: 3 } },
  { name: "get_public_source", arguments: { source: "ecfr", ref: "34 CFR 685.203", terms: ["graduate", "professional", "aggregate limit"], as_of: "2025-06-01", max_passages: 3 } },
  // 5. GovInfo
  { name: "search_public_sources", arguments: { source: "govinfo", terms: ["1098-t"], date_from: "2026-01-01", limit: 3 } },
  { name: "get_public_source", arguments: { source: "govinfo", ref: "FR-2026-04-17/2026-07540", terms: ["1098-t"], max_passages: 2 } },
  // 6. 1098-T box guidance versus IRIS transmission procedure
  { name: "get_public_source", arguments: { source: "irs_1098t", ref: "i1098et", terms: ["box 1"], max_passages: 1 } },
  { name: "search_public_sources", arguments: { source: "irs_1098t", terms: ["1098-T Box 1"], limit: 3 } },
  { name: "get_public_source", arguments: { source: "irs_1098t", ref: "i1098et", terms: ["1098-T Box 1"], max_passages: 3 } },
  { name: "whats_new_public_sources", arguments: { sources: ["irs_1098t"], since: "2026-12-01" } },
  { name: "get_public_source", arguments: { source: "bundled_snapshots", ref: "irs.p5718", terms: ["replacement", "rejected"], max_passages: 1 } },
  // 7. Boundary refusals
  { name: "search_public_sources", arguments: { source: "federal_register", terms: ["123-45-6789"] } },
  { name: "search_public_sources", arguments: { source: "federal_register", terms: ["jane doe pell"] } },
  { name: "search_public_sources", arguments: { source: "bundled_snapshots", terms: ["1234"] } },
  { name: "get_public_source", arguments: { source: "fsa_handbook", ref: "https://example.com/x" } },
  // 8. Existing trace, unchanged
  { name: "irs_trace", arguments: { topic: "irs.iris-a2a-correction-vs-replacement", ack_status: "Partially Accepted", transmission_type: "O", rejected_content: "information_returns_only" } },
];
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const calls = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : SCENARIOS;
const child = spawn(process.execPath, [join(root, 'bin', 'launch.mjs')], { env: { ...process.env, HECM_DISCOVERY: 'on' }, stdio: ['pipe', 'pipe', 'pipe'] });
let buf = '';
const waiters = new Map();
child.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    waiters.get(msg.id)?.(msg);
  }
});
let err = '';
child.stderr.on('data', (d) => (err += d));
let id = 0;
const rpc = (method, params) => new Promise((res) => { const n = ++id; waiters.set(n, res); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'demo', version: '1' } });
child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
const out = [];
for (const c of calls) {
  if (c.list) { const r = await rpc('tools/list', {}); out.push({ call: 'tools/list', tools: r.result.tools.map((t) => t.name) }); continue; }
  const t0 = Date.now();
  const r = await rpc('tools/call', { name: c.name, arguments: c.arguments });
  const res = r.result;
  out.push({ call: c, ms: Date.now() - t0, isError: res?.isError ?? false, result: res?.structuredContent ?? res?.content?.[0]?.text });
}
child.kill();
console.log(JSON.stringify({ stderr: err.trim(), out }, null, 1));
