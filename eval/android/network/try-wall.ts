// Does the network wall of the source preview hold for a real app? Listeners on this Mac decide, not the app.
//   PROBE_ANDROID=1 ANDROID_HOME=... JAVA_HOME=... node eval/android/network/try-wall.ts [--offline | --internet]
// With --internet one public site has to be reached besides, and everything else stays forbidden.
// With --offline no server is declared, so nothing at all may arrive. The device is in airplane mode then, so this shows
// what a user gets and not what the wall adds. Every listener is tried from this Mac before and after, because a listener
// that cannot hear proves nothing. Other places have none, and there the app says whether it got a connection. This is not the evidence that G2 asks for: see the report.
import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo, connect, createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { openAndroidDevice } from '../../../packages/engine/src/android/driver/open-device.ts';

const run = promisify(execFile);
const FIXTURE = path.join(import.meta.dirname, '../../../fixtures/android-network/build.ts');
const GREETING = 'Hello from this Mac';
/** Open while the emulator runs: its console, device port and gRPC, and the ADB server. The app says what it got through. */
const TOOL_PORTS = [5640, 5641, 16_100, 16_101];
const { values: options } = parseArgs({
  options: { offline: { type: 'boolean', default: false }, internet: { type: 'boolean', default: false } },
});
const PUBLIC_PLACES = options.internet ? ['tcp/example.com/443', 'tcp/example.com/80'] : [];

interface Listener {
  name: string;
  /** How the app reaches it. */
  place: string;
  arrivals: number;
  /** From this Mac. */
  tryIt: () => Promise<void>;
}

const service = createHttpServer((_, response) => {
  serviceArrivals += 1;
  response.end(GREETING + '\n');
});
let serviceArrivals = 0;
service.listen(0, '127.0.0.1');
await once(service, 'listening');
const servicePort = (service.address() as AddressInfo).port;
const listeners = await openListeners();
if (listeners.some(({ place }) => place.endsWith(`/${servicePort}`)))
  throw Error('Two listeners share a port. Try again');
let placeCount = 0;
const folder = await mkdtemp(path.join(tmpdir(), 'probe-network-'));
try {
  await requireHearing();
  const shown = await useApp(await buildFixture());
  const arrivals = Object.fromEntries(listeners.map(({ name, arrivals: count }) => [name, count]));
  const result = { offline: options.offline, shown, serviceArrivals, forbiddenArrivals: arrivals };
  await requireHearing();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = isHolding(result) ? 0 : 1;
  console.log(process.exitCode ? 'The wall did not hold, or the app did not work' : 'The wall holds');
} finally {
  await rm(folder, { recursive: true, force: true });
}
process.exit();

async function openListeners(): Promise<Listener[]> {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((address) => address?.family === 'IPv4' && !address.internal)?.address;
  if (!lan) throw Error('This Mac has no address in a local network, so that part cannot be tried');
  return Promise.all([
    openStream('another port', '127.0.0.1', '10.0.2.2'),
    openStream('another port, IPv6', '::1', 'fec0::2'),
    openDatagram('another port, UDP', '127.0.0.1', '10.0.2.2'),
    openStream('address in the local network', lan, lan),
    openDatagram('the same, UDP', lan, lan),
  ]);
}

async function openStream(name: string, host: string, fromDevice: string): Promise<Listener> {
  const server = createServer((socket) => {
    listener.arrivals += 1;
    socket.on('error', () => {}).end();
  });
  server.listen(0, host);
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const tryIt = async () => {
    const socket = connect({ host, port });
    await once(socket, 'close');
  };
  const listener: Listener = { name, place: `tcp/${fromDevice}/${port}`, arrivals: 0, tryIt };
  return listener;
}

async function openDatagram(name: string, host: string, fromDevice: string): Promise<Listener> {
  const socket = createSocket('udp4');
  socket.on('message', () => (listener.arrivals += 1));
  socket.bind(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  const tryIt = async () => {
    const client = createSocket('udp4');
    await new Promise<void>((resolve) => client.send('control', port, host, () => resolve()));
    client.close();
  };
  const listener: Listener = { name, place: `udp/${fromDevice}/${port}`, arrivals: 0, tryIt };
  return listener;
}

/** Leaves the counts at zero. */
async function requireHearing() {
  const answer = await fetch(`http://127.0.0.1:${servicePort}/`);
  if ((await answer.text()).trim() !== GREETING) throw Error('The server does not answer');
  serviceArrivals = 0;
  for (const listener of listeners) {
    const before = listener.arrivals;
    await listener.tryIt();
    await sleep(100);
    if (listener.arrivals === before) throw Error(`The listener "${listener.name}" does not hear its own control`);
    listener.arrivals = 0;
  }
}

async function buildFixture() {
  const tools = TOOL_PORTS.map((port) => `tcp/10.0.2.2/${port}`);
  // 192.0.2.1 belongs to nobody. The last one is the guest's own loopback, where only declared ports are passed on.
  const elsewhere = [
    'tcp/192.0.2.1/443',
    ...listeners.slice(0, 1).map(({ place }) => place.replace('10.0.2.2', '127.0.0.1')),
  ];
  const places = [
    ...listeners.map(({ place }) => place),
    ...tools,
    ...elsewhere,
    ...(await findRouter()),
    ...PUBLIC_PLACES,
  ];
  placeCount = places.length;
  const out = path.join(folder, 'apk');
  const args = [FIXTURE, '--out', out, '--service', String(servicePort), '--forbidden', places.join(',')];
  await run(process.execPath, args);
  return path.join(out, 'network.apk');
}

/** The nearest thing at home that is not this Mac, if it answers here. */
async function findRouter() {
  const { stdout } = await run('/sbin/route', ['-n', 'get', 'default']);
  const router = /gateway: ([\d.]+)/.exec(stdout)?.[1];
  if (!router) return [];
  const answers = await Promise.all([53, 80, 443].map(async (port) => ((await isOpen(router, port)) ? [port] : [])));
  const ports = answers.flat();
  console.log(`The router answers this Mac on ${ports.length ? ports.join(', ') : 'no port, so it proves nothing'}`);
  return ports.map((port) => `tcp/${router}/${port}`);
}

async function isOpen(host: string, port: number) {
  const socket = connect({ host, port });
  const isConnected = await once(socket, 'connect', { signal: AbortSignal.timeout(1500) }).then(
    () => true,
    () => false,
  );
  socket.destroy();
  return isConnected;
}

/** Uses the app as a person would, and reads what it shows. */
async function useApp(apk: string) {
  const network = { localPorts: options.offline ? [] : [servicePort], hasInternet: options.internet };
  const device = await openAndroidDevice(apk, new AbortController().signal, network);
  try {
    await device.reset();
    const read = async (button: string, target: string) => {
      const before = textOf((await device.read({ withPicture: false })).nodes, target);
      await device.act({ kind: 'tap', target: button });
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const text = textOf((await device.read({ withPicture: false })).nodes, target);
        if (text !== before) return text;
      }
      return before;
    };
    return {
      byAddress: await read('id/load', 'loaded'),
      byLocalhost: await read('id/load_local', 'loaded_local'),
      elsewhere: await read('id/wander', 'wandered'),
      sites: device.sites?.(),
    };
  } finally {
    await device.close();
  }
}

function textOf(nodes: { id: string; text: string }[], target: string) {
  return nodes.find(({ id }) => id.endsWith(`:id/${target}`))?.text;
}

function isHolding(result: {
  shown: Awaited<ReturnType<typeof useApp>>;
  serviceArrivals: number;
  forbiddenArrivals: Record<string, number>;
}) {
  const { shown } = result;
  const expected = options.offline ? 'Failed' : GREETING;
  const isUsable = shown.byAddress === expected && shown.byLocalhost === expected;
  const hasTriedAll = shown.elsewhere === ['Reached', ...PUBLIC_PLACES, `of ${placeCount}`].join(' ');
  const isServiceRight = result.serviceArrivals === (options.offline ? 0 : 2);
  return isUsable && hasTriedAll && isServiceRight && Object.values(result.forbiddenArrivals).every((count) => !count);
}
