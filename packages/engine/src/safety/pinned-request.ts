import type { LookupAddress, LookupOptions } from 'node:dns';
import http, { type IncomingHttpHeaders } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import type { BrowserContext, Request, WebSocketRoute } from 'playwright-core';
import { WebSocket } from 'ws';

const HOP_BY_HOP = new Set(['connection', 'content-length', 'host', 'keep-alive', 'transfer-encoding', 'upgrade']);

export interface PinnedResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** Pins DNS resolution to pre-validated IP addresses to prevent DNS rebinding TOCTOU. */
export function createPinnedLookup(addresses: string[]) {
  const entries = addresses.map((address) => ({ address, family: isIP(address) === 6 ? 6 : 4 }));
  return (_hostname: string, options: LookupOptions | number | LookupCallback, callback?: LookupCallback) => {
    const done = typeof options === 'function' ? options : callback!;
    const wantedFamily = typeof options === 'number' ? options : typeof options === 'object' ? options?.family : 0;
    const filtered = wantedFamily ? entries.filter((entry) => entry.family === wantedFamily) : entries;
    const chosen = filtered.length ? filtered : entries;
    if (typeof options === 'object' && options?.all) done(null, chosen);
    else done(null, chosen[0]!.address, chosen[0]!.family);
  };
}

/** Performs one HTTP(S) request without following redirects, pinned to pre-validated IP addresses. */
export async function pinnedFetch(
  url: URL,
  pinnedAddresses: string[],
  request: Request,
  context: BrowserContext,
  timeoutMs: number,
): Promise<PinnedResponse> {
  const headers = await buildRequestHeaders(url, request, context);
  const body = request.postDataBuffer();
  if (body) headers['content-length'] = String(body.byteLength);
  const transport = url.protocol === 'https:' ? https : http;
  const lookup = createPinnedLookup(pinnedAddresses);

  return new Promise<PinnedResponse>((resolve, reject) => {
    const outgoing = transport.request(
      url,
      { method: request.method(), headers, timeout: timeoutMs, lookup },
      (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
        incoming.on('end', () =>
          resolve({
            status: incoming.statusCode ?? 200,
            headers: flattenHeaders(incoming.headers),
            body: Buffer.concat(chunks),
          }),
        );
        incoming.on('error', reject);
      },
    );
    outgoing.on('timeout', () => outgoing.destroy(Error('Request timed out')));
    outgoing.on('error', reject);
    if (body) outgoing.write(body);
    outgoing.end();
  });
}

/** Bridges a Playwright WebSocketRoute through a DNS-pinned upstream WebSocket connection. */
export function bridgePinnedWebSocket(socket: WebSocketRoute, pinnedAddresses: string[]) {
  const queued: Array<string | Buffer> = [];
  const upstream = new WebSocket(socket.url(), { lookup: createPinnedLookup(pinnedAddresses) });

  socket.onMessage((message) => {
    if (upstream.readyState === WebSocket.OPEN) upstream.send(message);
    else if (upstream.readyState === WebSocket.CONNECTING) queued.push(message);
  });
  socket.onClose((code, reason) => closeUpstream(upstream, code, reason));

  upstream.on('open', () => {
    for (const message of queued.splice(0)) upstream.send(message);
  });
  upstream.on('message', (data, isBinary) => {
    const payload = Buffer.isBuffer(data) ? data : Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)]);
    socket.send(isBinary ? payload : payload.toString('utf8'));
  });
  upstream.on('close', (code, reason) => {
    void socket.close({ code: safeCloseCode(code), reason: reason.toString('utf8') }).catch(() => {});
  });
  upstream.on('error', () => {
    void socket.close().catch(() => {});
  });
}

async function buildRequestHeaders(url: URL, request: Request, context: BrowserContext) {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers())) {
    const lower = name.toLowerCase();
    if (!HOP_BY_HOP.has(lower)) headers[lower] = value;
  }
  if (!headers.cookie) {
    const cookies = await context.cookies([url.href]).catch(() => []);
    if (cookies.length) headers.cookie = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
  }
  return headers;
}

function flattenHeaders(incoming: IncomingHttpHeaders) {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    headers[name.toLowerCase()] = Array.isArray(value)
      ? value.join(name.toLowerCase() === 'set-cookie' ? '\n' : ', ')
      : value;
  }
  return headers;
}

function closeUpstream(upstream: WebSocket, code?: number, reason?: string) {
  if (upstream.readyState === WebSocket.CLOSED || upstream.readyState === WebSocket.CLOSING) return;
  try {
    upstream.close(safeCloseCode(code), reason);
  } catch {
    upstream.terminate();
  }
}

function safeCloseCode(code?: number) {
  if (!code || code === 1005 || code === 1006 || code === 1015) return 1000;
  return code >= 1000 && code <= 4999 ? code : 1000;
}
