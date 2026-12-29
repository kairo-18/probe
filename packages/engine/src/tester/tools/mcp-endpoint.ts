import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { TOOLS } from './tool-definitions.ts';

export type CallTool = (toolName: string, args: Record<string, unknown>) => Promise<string>;

const LIMIT_KEYWORDS = new Set([
  '$schema',
  'additionalProperties',
  'maximum',
  'maxItems',
  'maxLength',
  'minimum',
  'minItems',
  'minLength',
  'pattern',
]);

/** Lets a tester comment on what it does without an extra model turn. The system prompt says when: once, not per tool. */
const remark = z.string().max(240).optional().describe('First-person remark.');

/** Answers one MCP request of a tester's harness. Probe's tools are all a tester gets. */
export async function handleMcpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  callTool: CallTool,
  tools = TOOLS,
) {
  const server = createToolServer(callTool, tools);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.on('close', () => {
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request, response);
}

function createToolServer(callTool: CallTool, tools: typeof TOOLS) {
  const server = new McpServer({ name: 'probe', version: '1' });
  const listedTools: Tool[] = [];
  for (const [name, { description, input, acceptsRemark = true }] of Object.entries(tools)) {
    const inputSchema = acceptsRemark ? input.extend({ saw: remark }) : input;
    server.registerTool(name, { description, inputSchema }, async (args) => ({
      content: [{ type: 'text', text: await callTool(name, args) }],
    }));
    listedTools.push({ name, description, inputSchema: describeInput(inputSchema) });
  }
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listedTools }));
  return server;
}

/**
 * The shape of the input without its limits, such as the longest text. They are a fifth of what a model reads before
 * its first turn, and a call that breaks one is refused with the reason anyway.
 */
function describeInput(schema: z.ZodObject) {
  const withoutLimits = (key: string, value: unknown) =>
    LIMIT_KEYWORDS.has(key) && typeof value !== 'object' ? undefined : value;
  const shape = JSON.stringify(z.toJSONSchema(schema, { io: 'input' }), withoutLimits);
  return JSON.parse(shape) as { type: 'object'; properties: Record<string, object> };
}
