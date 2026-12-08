import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ZodError } from 'zod';
import { TOOL_DEFS } from './catalog.js';
import { buildPacket, ANSWER_CONTRACT } from './resolver.js';
import { SERVER_NAME, SERVER_VERSION } from './version.js';

const MAX_ARG_BYTES = 2048;

export const INSTRUCTIONS = [
  'Public-source federal student aid and IRS information-return tracer. It has no access to private data.',
  'Map the user question to a cataloged topic and typed enum inputs. Never send names, IDs, SSNs, file paths, URLs or free text.',
  'If questions_to_ask is not empty, ask the user before concluding.',
  'Write the answer in prose in this order:',
  ...ANSWER_CONTRACT.map((s, i) => `${i + 1}. ${s}`),
].join('\n');

export function createServer(): Server {
  const server = new Server({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_DEFS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const def = TOOL_DEFS.find((t) => t.name === req.params.name);
    if (!def) return refuse('unknown tool');
    const args = req.params.arguments ?? {};
    if (Buffer.byteLength(JSON.stringify(args)) > MAX_ARG_BYTES) return refuse('arguments too large');
    let input;
    try {
      input = def.parse(args);
    } catch (e) {
      // Report which fields failed, never echo the submitted values.
      const fields = e instanceof ZodError ? [...new Set(e.issues.map((i) => i.path.join('.') || (i.code === 'unrecognized_keys' ? 'extra fields' : 'input')))] : ['input'];
      return refuse(`invalid input: ${fields.join(', ')}. Only cataloged topics and listed enum values are accepted.`);
    }
    const packet = buildPacket(def.name, input as never);
    return { content: [{ type: 'text', text: JSON.stringify(packet, null, 2) }], structuredContent: packet };
  });

  return server;
}

function refuse(message: string) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}
