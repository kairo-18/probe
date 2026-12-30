import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { RpcMethod, RpcParams, RpcResult } from '@probe/contract';
import type { SessionManager } from '../sessions/session-manager.ts';
import type { Store } from '../storage/store.ts';
import { handleMcpRequest } from '../tester/tools/mcp-endpoint.ts';
import type { LiveClients } from './live-clients.ts';
import { parseRecordingPath, sendRecordingFile } from './recording-files.ts';
import { isAuthorized, isOriginAllowed, matchesSecret } from './request-access.ts';

const HOST = '127.0.0.1';
const MAX_REQUEST_LENGTH = 1e6;

export type CallRpc = <M extends RpcMethod>(method: M, params: RpcParams<M>) => Promise<RpcResult<M>>;

export interface HttpServerOptions {
  /** 0 picks a free port. */
  port: number;
  token: string;
  store: Store;
  sessions: SessionManager;
  liveClients: LiveClients;
  callRpc: CallRpc;
}

/** Serves the API described at the top of the contract, and an MCP endpoint per tester. Local connections only. */
export async function startHttpServer(options: HttpServerOptions) {
  const server = createServer((request, response) => {
    void handleRequest(options, request, response).catch((error) => sendError(request, response, error));
  });
  server.on('upgrade', (request, socket, head) => handleUpgrade(options, request, socket, head));
  const port = await listen(server, options.port);
  return {
    url: `http://${HOST}:${port}`,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

async function listen(server: Server, port: number) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(port, HOST, resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Failed to bind');
  return address.port;
}

async function handleRequest(options: HttpServerOptions, request: IncomingMessage, response: ServerResponse) {
  if (!isOriginAllowed(request)) return sendStatus(response, 403);
  setCorsHeaders(request, response);
  if (request.method === 'OPTIONS') return sendStatus(response, 204);

  const url = new URL(request.url!, `http://${HOST}`);
  if (url.pathname.startsWith('/mcp/')) return handleTesterRequest(options, url, request, response);
  if (!isAuthorized(request, url, options.token)) return sendStatus(response, 401);

  response.setHeader('Cache-Control', 'no-store');
  if (url.pathname === '/rpc' && request.method === 'POST') return handleRpc(options, request, response);
  const recording = parseRecordingPath(url.pathname);
  if (recording && request.method === 'GET') return sendRecordingFile(options.store, recording, request, response);
  sendStatus(response, 404);
}

/** Each tester has its own endpoint and token, which open nothing else. */
async function handleTesterRequest(
  { sessions }: HttpServerOptions,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const run = sessions.findRunByMcpPath(url.pathname);
  const isHarness =
    run && matchesSecret(request.headers.authorization, 'Bearer ' + run.mcpToken) && !request.headers.origin;
  if (!isHarness) return sendStatus(response, 403);
  await handleMcpRequest(
    request,
    response,
    (toolName, args) => run.callTool(toolName, args),
    'tools' in run ? run.tools : undefined,
  );
}

async function handleRpc({ callRpc }: HttpServerOptions, request: IncomingMessage, response: ServerResponse) {
  response.setHeader('Content-Type', 'application/json');
  const { method, params } = JSON.parse(await readBody(request));
  const result = await callRpc(method, params ?? {});
  response.end(JSON.stringify({ ok: true, result }));
}

async function readBody(request: IncomingMessage) {
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) {
    body += chunk;
    if (body.length > MAX_REQUEST_LENGTH) throw Error('Request too large');
  }
  return body;
}

function handleUpgrade(options: HttpServerOptions, request: IncomingMessage, socket: Duplex, head: Buffer) {
  const url = URL.parse(request.url!, `http://${HOST}`);
  const isAccepted = url?.pathname === '/ws' && isOriginAllowed(request) && isAuthorized(request, url, options.token);
  if (isAccepted) options.liveClients.accept(request, socket, head);
  else socket.destroy();
}

function setCorsHeaders(request: IncomingMessage, response: ServerResponse) {
  const { origin } = request.headers;
  if (origin) response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range');
  response.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  response.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges');
}

function sendStatus(response: ServerResponse, status: number) {
  response.writeHead(status).end();
}

/** RPC errors are answers, with status 200. */
function sendError(request: IncomingMessage, response: ServerResponse, error: Error) {
  if (!response.headersSent && request.url !== '/rpc') response.writeHead(404);
  response.end(JSON.stringify({ ok: false, error: { code: 'ENGINE', message: error.message } }));
}
