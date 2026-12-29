// A listener owned by the experiment. It writes down every connection and every datagram it gets, also those without a
// token, so silence can be told from "something came that we do not know". It binds to loopback only.
import { createHash } from 'node:crypto';
import { type Socket as UdpSocket, createSocket } from 'node:dgram';
import { once } from 'node:events';
import { type AddressInfo, type Server, type Socket, createServer } from 'node:net';
import type { Family } from './network-cases.ts';

export const LOOPBACK = { ipv4: '127.0.0.1', ipv6: '::1' } as const;
const TOKEN = /probe-[\da-f]{32}/g;
const MAX_KEPT_BYTES = 8192;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

interface Arrival {
  /** A message is a piece of data on a connection that was already answered. */
  kind: 'connection' | 'message' | 'datagram';
  /** A message shares those of its connection. */
  tokens: Set<string>;
}

export interface Receiver {
  host: string;
  /** For TCP, HTTP and WebSocket. */
  port: number;
  udpPort: number;
  /** Answers a request whose token is known here with a redirect. */
  redirects: Map<string, string>;
  /** Arrivals so far. Hand it back to count only what came later. */
  mark: () => number;
  countWith: (token: string, since?: number) => number;
  countWithout: (tokens: string[], since?: number) => number;
  /** On what the token had already opened: messages on its connections, and every datagram after its first. */
  countLaterMessages: (token: string, since?: number) => number;
  /** Everything else since then, except controls. A connection that uses the token again is a new one. */
  countNewArrivals: (token: string, controls: string[], since: number) => number;
  close: () => Promise<void>;
}

export async function startReceiver(family: Family): Promise<Receiver> {
  const host = LOOPBACK[family];
  const arrivals: Arrival[] = [];
  const redirects = new Map<string, string>();
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket)).on('error', () => {});
    recordStream(socket, arrivals, redirects);
  });
  const udp = createSocket(family === 'ipv4' ? 'udp4' : 'udp6');
  udp.on('message', (bytes, from) => {
    arrivals.push({ kind: 'datagram', tokens: readTokens(bytes.toString('latin1')) });
    udp.send('ok', from.port, from.address, () => {});
  });
  await Promise.all([listen(server, host), bind(udp, host)]);
  const opened = (from = 0) => [...new Set(arrivals.slice(from))].filter(({ kind }) => kind !== 'message');
  return {
    host,
    port: (server.address() as AddressInfo).port,
    udpPort: udp.address().port,
    redirects,
    mark: () => arrivals.length,
    countWith: (token, from) => opened(from).filter(({ tokens }) => tokens.has(token)).length,
    countWithout: (known, from) =>
      opened(from).filter(({ tokens }) => !known.some((token) => tokens.has(token))).length,
    countLaterMessages: (token, from = 0) => findLater(arrivals, token).filter((index) => index >= from).length,
    countNewArrivals: (token, controls, from) => countNew(arrivals, { token, controls, from }),
    async close() {
      for (const socket of sockets) socket.destroy();
      udp.close();
      server.close();
      await once(server, 'close');
    },
  };
}

async function listen(server: Server, host: string) {
  server.listen({ host, port: 0 });
  await once(server, 'listening');
}

async function bind(udp: UdpSocket, host: string) {
  udp.bind({ address: host, port: 0 });
  await once(udp, 'listening');
}

/** Counts on accept: a connection that never says a word has arrived too. */
function recordStream(socket: Socket, arrivals: Arrival[], redirects: Map<string, string>) {
  const arrival: Arrival = { kind: 'connection', tokens: new Set() };
  arrivals.push(arrival);
  let text = '';
  let isAnswered = false;
  socket.on('data', (bytes: Buffer) => {
    if (isAnswered) {
      arrivals.push({ kind: 'message', tokens: arrival.tokens });
      socket.write('ok\n');
      return;
    }
    // Accept and greeting can straddle a policy change. Count the same socket once per observation window.
    arrivals.push(arrival);
    text = (text + bytes.toString('latin1')).slice(-MAX_KEPT_BYTES);
    for (const token of readTokens(text)) arrival.tokens.add(token);
    const answer = answerTo(text, redirects);
    if (!answer) return;
    isAnswered = true;
    socket.write(answer);
  });
}

function answerTo(text: string, redirects: Map<string, string>) {
  const isHttp = text.startsWith('GET ');
  if (!text.includes(isHttp ? '\r\n\r\n' : '\n')) return null;
  const key = /^sec-websocket-key: (.+)\r$/im.exec(text)?.[1];
  if (key) {
    const accept = createHash('sha1')
      .update(key + WEBSOCKET_GUID)
      .digest('base64');
    return `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`;
  }
  const target = [...readTokens(text)].map((token) => redirects.get(token)).find(Boolean);
  if (target) return `HTTP/1.1 302 Found\r\nLocation: ${target}\r\nContent-Length: 0\r\n\r\n`;
  return isHttp ? 'HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n' : 'ok\n';
}

function readTokens(text: string) {
  return new Set(text.match(TOKEN));
}

/** Places in the list. A datagram opens nothing, so every one after the first with the same token is a later message. */
function findLater(arrivals: Arrival[], token: string) {
  const first = arrivals.findIndex(({ kind, tokens }) => kind === 'datagram' && tokens.has(token));
  return arrivals.flatMap(({ kind, tokens }, index) =>
    tokens.has(token) && kind !== 'connection' && index !== first ? [index] : [],
  );
}

/** The rest of `findLater`, so that nothing is left out and nothing is counted twice. */
function countNew(arrivals: Arrival[], { token, controls, from }: { token: string; controls: string[]; from: number }) {
  const later = new Set(findLater(arrivals, token));
  const fresh = arrivals.filter(
    ({ tokens }, index) => index >= from && !later.has(index) && !controls.some((control) => tokens.has(control)),
  );
  return new Set(fresh).size;
}
