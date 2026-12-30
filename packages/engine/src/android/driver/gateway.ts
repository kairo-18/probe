// The only way out for an app that may use the internet. The emulator passes every TCP connection of the device on to
// this proxy, whatever the app thinks it does, and the sandbox leaves the emulator no other way but DNS. A sandbox
// profile cannot tell a public address from one at home, so that is decided here. Nothing is decrypted.
import { lookup } from 'node:dns/promises';
import { once } from 'node:events';
import { type IncomingMessage, type ServerResponse, createServer, request as requestFrom } from 'node:http';
import { type AddressInfo, type Socket, connect, isIP, isIPv6 } from 'node:net';
import type { Duplex } from 'node:stream';
import type { AndroidSite } from '@probe/contract';
import { isPublicAddress } from './public-address.ts';
import { isHostName, readTlsName } from './tls-name.ts';

const CONNECT_TIMEOUT_MS = 15_000;
/** The worker needs files and connections of its own, whatever an app opens. */
const MAX_CONNECTIONS = 500;
/** On one connection an app can send any number of requests. */
const MAX_REQUESTS = 500;
const LOOPBACK = ['127.0.0.1', '::1'];

interface GatewayOptions {
  /** The ports of this Mac that may be reached too. */
  localPorts: number[];
  onSite: (site: AndroidSite) => void;
  /** Replaced by tests. */
  isPublic?: (address: string) => boolean;
}

export type Gateway = Awaited<ReturnType<typeof openGateway>>;

export async function openGateway({ localPorts, onSite, isPublic = isPublicAddress }: GatewayOptions) {
  const sockets = new Set<Duplex>();
  const keep = (socket: Duplex) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  };
  const rules = { localPorts, onSite, isPublic, keep, requests: { count: 0 } };
  const pass = (incoming: IncomingMessage, outgoing: ServerResponse) => void passRequest(incoming, outgoing, rules);
  // Node would tell an app to go on with its request before anybody has judged where it goes.
  const server = createServer(pass).on('checkContinue', pass);
  server.on('connection', (socket) => {
    // Each request that waits on it listens for its end.
    keep(socket.setMaxListeners(0).on('error', () => {}));
  });
  server.on('connect', ({ url = '' }: IncomingMessage, socket: Duplex, head: Buffer) =>
    passConnection(url, socket, head, rules),
  );
  // A WebSocket without encryption, on port 80.
  server.on('upgrade', (incoming, socket, head) => void passUpgrade(incoming, socket, head, rules));
  server.maxConnections = MAX_CONNECTIONS;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = () => {
    server.close();
    for (const socket of sockets) socket.destroy();
  };
  return { port: (server.address() as AddressInfo).port, close };
}

interface Rules extends Required<GatewayOptions> {
  /** Ends the connection together with the gateway. */
  keep: (socket: Duplex) => void;
  /** Those on their way to a server. */
  requests: { count: number };
}

// ---------- everything but plain HTTP ----------

/** The emulator names an address, not a site: the device has already looked it up. */
function passConnection(target: string, socket: Duplex, head: Buffer, rules: Rules) {
  const { host, port } = parseTarget(target);
  if (!isPort(port)) return refuse(socket, 400);
  const isLocal = LOOPBACK.includes(host) && rules.localPorts.includes(port);
  if (!isLocal && !(isIP(host) && rules.isPublic(host))) {
    report(rules, host, port, 'blocked');
    return refuse(socket, 403);
  }
  const note = isLocal ? () => {} : (name: string, outcome: Outcome) => report(rules, name, port, outcome);
  let isOpen = false;
  const upstream = reach({ host, port, rules }, () => {
    isOpen = true;
    socket.write('HTTP/1.1 200 Connection established\r\n\r\n');
    nameSite(socket, head, (name) => note(name ?? host, 'reached'));
    join(socket, upstream, head);
  });
  upstream.once('error', ({ code }: NodeJS.ErrnoException) => {
    if (isOpen) return;
    // Without IPv6 on this Mac every site would fail once, before the device tries IPv4.
    if (!(isIPv6(host) && ['EHOSTUNREACH', 'ENETUNREACH'].includes(code ?? ''))) note(host, 'failed');
    refuse(socket, 502);
  });
  socket.once('close', () => upstream.destroy()); // the app can give up before there is an answer
}

function parseTarget(target: string) {
  const [, ipv6, other, port] = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(target) ?? [];
  return { host: ipv6 ?? other ?? '', port: Number(port) };
}

const isPort = (port: number) => port >= 1 && port <= 65_535;

/** Listens along, without holding anything back. */
function nameSite(socket: Duplex, head: Buffer, tell: (name: string | null) => void) {
  let bytes = Buffer.alloc(0);
  const finish = (name: string | null) => {
    socket.off('data', listen).off('close', giveUp);
    tell(name);
  };
  const listen = (chunk: Buffer) => {
    bytes = Buffer.concat([bytes, chunk]);
    const name = readTlsName(bytes);
    if (name !== undefined) finish(name);
  };
  const giveUp = () => finish(null);
  socket.on('data', listen).once('close', giveUp);
  if (head.length) listen(head);
}

// ---------- plain HTTP on port 80, which the emulator turns into requests to a proxy ----------

async function passRequest(incoming: IncomingMessage, outgoing: ServerResponse, rules: Rules) {
  incoming.on('error', () => {});
  const site = await findSite(incoming.url, rules);
  // An answer that waits for an earlier one does not hear that the connection has ended, so the socket is asked.
  const { socket } = incoming;
  // Without a word: an answer from here would look like one from the server of the app.
  if (!site || socket.destroyed || rules.requests.count >= MAX_REQUESTS) return void socket.destroy();
  rules.requests.count += 1;
  const upstream = requestFrom({
    host: site.address,
    port: site.port,
    path: site.path,
    method: incoming.method,
    headers: withoutProxyHeaders(incoming.rawHeaders),
    setHost: false,
    agent: false,
  });
  upstream.once('socket', rules.keep);
  upstream.once('continue', () => outgoing.writeContinue());
  upstream.setTimeout(CONNECT_TIMEOUT_MS * 4, () => upstream.destroy());
  upstream.once('response', (answer) => {
    report(rules, site.name, site.port, 'reached');
    try {
      outgoing.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.rawHeaders);
    } catch {
      // Node reads some answers that it refuses to write.
      return void socket.destroy();
    }
    answer.on('error', () => socket.destroy()).pipe(outgoing);
  });
  upstream.on('error', () => {
    if (!outgoing.headersSent) report(rules, site.name, site.port, 'failed');
    socket.destroy();
  });
  const end = () => upstream.destroy();
  socket.once('close', end);
  upstream.once('close', () => {
    rules.requests.count -= 1;
    socket.off('close', end);
  });
  incoming.pipe(upstream);
}

async function passUpgrade(incoming: IncomingMessage, socket: Duplex, head: Buffer, rules: Rules) {
  const site = await findSite(incoming.url, rules);
  if (!site || socket.destroyed) return socket.destroy();
  const upstream = reach({ host: site.address, port: site.port, rules }, () => {
    report(rules, site.name, site.port, 'reached');
    const headers = withoutProxyHeaders(incoming.rawHeaders);
    const lines = headers.flatMap((name, index) => (index % 2 ? [] : [`${name}: ${headers[index + 1]}`]));
    upstream.write([`${incoming.method} ${site.path} HTTP/1.1`, ...lines, '', ''].join('\r\n'), 'latin1');
    join(socket, upstream, head);
  });
  upstream.once('error', () => socket.destroy());
  socket.once('close', () => upstream.destroy());
}

/** By a name this time. The address that was judged is also the one that is used, so a second answer changes nothing. */
async function findSite(target = '', rules: Rules) {
  const url = URL.canParse(target) ? new URL(target) : null;
  if (url?.protocol !== 'http:') return null;
  const name = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port || 80);
  const found = await lookup(name, { all: true }).catch(() => null);
  const address = found?.find((entry) => rules.isPublic(entry.address))?.address;
  if (address) return { name, address, port, path: url.pathname + url.search };
  report(rules, name, port, found ? 'blocked' : 'failed');
  return null;
}

function withoutProxyHeaders(rawHeaders: string[]) {
  return rawHeaders.filter((_, index) => !/^proxy-/i.test(rawHeaders[index - (index % 2)]!));
}

// ---------- both ----------

type Outcome = AndroidSite['outcome'];

function report({ onSite }: Rules, host: string, port: number, outcome: Outcome) {
  if (isIP(host) || isHostName(host)) onSite({ host, port, outcome });
}

function reach({ host, port, rules }: { host: string; port: number; rules: Rules }, onConnect: () => void): Socket {
  const upstream = connect({ host, port });
  rules.keep(upstream);
  upstream.setTimeout(CONNECT_TIMEOUT_MS, () => upstream.destroy(Error('No answer')));
  return upstream.once('connect', () => {
    upstream.setTimeout(0);
    onConnect();
  });
}

function join(socket: Duplex, upstream: Socket, head: Buffer) {
  if (head.length) upstream.write(head);
  socket.pipe(upstream).pipe(socket);
  for (const [one, other] of [
    [socket, upstream],
    [upstream, socket],
  ] as const)
    one.on('error', () => other.destroy()).once('close', () => other.destroy());
}

function refuse(socket: Duplex, status: number) {
  if (!socket.destroyed) socket.end(`HTTP/1.1 ${status} Refused\r\nContent-Length: 0\r\n\r\n`);
}
