import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { TOOLS } from './tool-definitions.ts';

export type CallTool = (toolName: string, args: Record<string, unknown>) => Promise<string>;

/** Lets a tester comment on what it does without an extra model turn. */
const remark = z
  .string()
  .max(240)
  .optional()
  .describe(
    'What you just noticed or why you do this: one short first-person sentence for the developer watching. Use on every new page and before each test idea.',
  );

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
  for (const [name, { description, input, acceptsRemark = true }] of Object.entries(tools)) {
    const inputSchema = acceptsRemark ? input.extend({ saw: remark }) : input;
    server.registerTool(name, { description, inputSchema }, async (args) => ({
      content: [{ type: 'text', text: await callTool(name, args) }],
    }));
  }
  return server;
}
