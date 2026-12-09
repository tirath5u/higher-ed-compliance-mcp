import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.js';
import { egressAllowlist, initDiscovery } from './discovery/tools.js';
import { installEgressGuard, sandboxOk, sandboxReport } from './guard.js';
import { loadSources } from './sources.js';
import { loadTopics } from './crosswalk.js';

// Fail closed: refuse to serve unless the Node permission model confines this process.
const report = sandboxReport();
if (!sandboxOk(report)) {
  process.stderr.write(`higher-ed-compliance-mcp: refusing to start, sandbox not enforced: ${JSON.stringify(report)}\n`);
  process.exit(78);
}
initDiscovery();
installEgressGuard(egressAllowlist());
loadSources();
loadTopics();
await createServer().connect(new StdioServerTransport());
process.stderr.write(`higher-ed-compliance-mcp: ready (stdio, sandboxed, ${egressAllowlist().length ? 'egress limited to official hosts' : 'egress blocked'})\n`);
