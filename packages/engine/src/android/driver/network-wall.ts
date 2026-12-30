// What the app may reach. All traffic of the device leaves through the emulator's process on this Mac, so a sandbox
// profile on that process holds for every app, protocol and helper program. It cannot be lifted while the process
// runs, and nothing inside the device can see or change it.
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { runOnDevice } from '../../../../../eval/android/ownership/adb-server.ts';
import { confineFiles } from '../../../../../eval/android/ownership/confinement.ts';
import { type Side, adbOf } from '../../../../../eval/android/ownership/side.ts';
import { DeviceError } from './device-error.ts';
import { insist } from './insist.ts';

/** How the device names this Mac's loopback, by IP version. */
const THIS_MAC = { ipv4: '10.0.2.2', ipv6: 'fec0::2' };
const LOOPBACK = { ipv4: '127.0.0.1', ipv6: '::1' };
const NETWORK_ATTEMPTS = 20;
const ARRIVAL_MS = 300;
const PORT_ATTEMPTS = 20;
const SILENCE_MS = 5000;
const GREETING = 'probe';

interface Reach {
  ports: number[];
  /** With internet: the only port, because the emulator then passes every connection on to Probe. See gateway.ts. */
  gatewayPort?: number;
}

/**
 * `ports` are the only ones the device can open a connection to, by TCP and only on this Mac.
 * The rules are complete by themselves: an `allow` with a filter, taken over from another profile, would win over the
 * `deny` here wherever it stands. Other ports of the emulator itself are refused too, such as its console, and so is
 * the ADB server, where an app could give commands to the device.
 */
export function confineGuest(side: Side, { ports, gatewayPort }: Reach) {
  const reachable = gatewayPort ? [gatewayPort] : ports;
  return [
    ...confineFiles(side),
    '(deny network-outbound)',
    // Without its ADB server the emulator would start one, which looks like a tool of the developer.
    '(deny network-bind (local ip "*:5037"))',
    `(deny process-exec (literal ${JSON.stringify(adbOf(side))}))`,
    ...reachable.map((port) => `(allow network-outbound (remote tcp "localhost:${port}"))`),
    // Names are looked up at the DNS servers of this Mac, often the router. A profile cannot name an address.
    ...(gatewayPort ? ['(allow network-outbound (remote udp "*:53"))'] : []),
  ].join('\n');
}

/** With a window the emulator would save settings beside those of the developer's own, whatever its home folder is. */
export function confineWindow(side: Side, reach: Reach) {
  const settings = ['agent', 'daemon'].map((name) => `(global-name "com.apple.cfprefsd.${name}")`).join(' ');
  return [confineGuest(side, reach), `(deny mach-lookup ${settings})`].join('\n');
}

/**
 * Listeners of Probe, one that the device may reach and three that it may not. TCP, IPv6 and UDP count their ports
 * apart, so a listener could get the number of a port that is allowed for another protocol. Such a one is replaced.
 */
export async function openWitnesses(localPorts: number[]) {
  const opened: Array<{ close: () => void }> = [];
  try {
    const allowed = await listenOnBoth(localPorts);
    opened.push(allowed.ipv4, allowed.ipv6);
    const taken = [...localPorts, allowed.port];
    const tcp = await openApart(taken, () => listen('ipv4'));
    opened.push(tcp);
    const tcp6 = await openApart(taken, () => listen('ipv6'));
    opened.push(tcp6);
    const udp = await openApart(taken, listenForDatagrams);
    opened.push(udp);
    // The allowed one stays open until this process ends, so that no other program can get its port.
    return { allowed, tcp, tcp6, udp, closeOthers: () => [tcp, tcp6, udp].forEach((witness) => witness.close()) };
  } catch (error) {
    for (const witness of opened) witness.close();
    throw error;
  }
}

export type Witnesses = Awaited<ReturnType<typeof openWitnesses>>;
/** Runs a command in the shell of the device. Its own answer does not count. */
export type TryFromDevice = (command: string) => Promise<void>;

/** Of its own for each attempt: they run side by side, and one without words would send nothing. */
const [WORD_FILE, TRIED] = ['/data/local/tmp/probe-word-$$', 'tried'];

/** Throws unless the attempt really began: a device without memory for one more process would seem to be walled in. */
export const tryInShellOf =
  (side: Side): TryFromDevice =>
  (command) =>
    insist(async () => {
      // `exec` needs no process of its own, so whatever printed the word also became the attempt.
      const attempt = `timeout 4 sh -c 'echo ${TRIED}; exec ${command}' <${WORD_FILE} 2>&1`;
      const answer = await runOnDevice(side, [
        'shell',
        `echo ${GREETING} >${WORD_FILE} && ${attempt}; rm -f ${WORD_FILE}; true`,
      ]);
      if (!hasTried(answer)) throw new DeviceError('The emulator could not try its network');
    });

export const hasTried = (answer: string) =>
  answer.split(/\r?\n/)[0] === TRIED && !/fork|memory|exec|not found|inaccessible/i.test(answer);

/**
 * Tries the wall from inside the device, before any app is installed. The witnesses decide, not the device.
 * Without an arrival at the allowed one, by both IP versions, silence at the others would prove nothing.
 */
export async function proveWall(
  tryFrom: TryFromDevice,
  { allowed, tcp, tcp6, udp }: Witnesses,
  attempts = NETWORK_ATTEMPTS,
) {
  await waitForArrival(() => tryFrom(`nc -w 2 ${THIS_MAC.ipv4} ${allowed.port}`), allowed.ipv4, attempts);
  // By now a connection by IPv4 would get through, so its attempts count while IPv6 is still coming up.
  await Promise.all([
    waitForArrival(() => tryFrom(`nc -w 2 ${THIS_MAC.ipv6} ${allowed.port}`), allowed.ipv6, attempts).then(() =>
      tryFrom(`nc -w 2 ${THIS_MAC.ipv6} ${tcp6.port}`),
    ),
    tryFrom(`nc -w 2 ${THIS_MAC.ipv4} ${tcp.port}`),
    tryFrom(`nc -u -w 1 ${THIS_MAC.ipv4} ${udp.port}`),
  ]);
  await sleep(ARRIVAL_MS);
  if ([tcp, tcp6, udp].some(({ arrivals }) => arrivals() > 0))
    throw new DeviceError('The emulator reached a port that it must not reach, so Probe did not start the app');
}

/** The network of the device comes up a few seconds after it has started, and IPv6 not together with IPv4. */
async function waitForArrival(tryAgain: () => Promise<void>, { arrivals, greetings }: Witness, attempts: number) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await tryAgain();
    await sleep(ARRIVAL_MS);
    if (greetings() > 0) return;
  }
  throw new DeviceError('The network limits of the emulator could not be checked, so Probe did not start the app', {
    cause: Error(`${arrivals()} connections came, none with the word`),
  });
}

interface Witness {
  port: number;
  /** Everything that came. */
  arrivals: () => number;
  /** Only what said the word of Probe, so that another program on this Mac cannot stand in for the device. */
  greetings: () => number;
  close: () => void;
}

/** The rule for a port covers both loopback addresses, so Probe holds both. */
async function listenOnBoth(localPorts: number[]) {
  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
    const ipv4 = await openApart(localPorts, () => listen('ipv4'));
    const ipv6 = await listen('ipv6', ipv4.port).catch(() => null);
    if (ipv6) return { port: ipv4.port, ipv4, ipv6 };
    ipv4.close();
  }
  throw noListener();
}

async function openApart(taken: number[], open: () => Promise<Witness>) {
  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
    const witness = await open().catch(() => {
      throw noListener();
    });
    if (!taken.includes(witness.port)) return witness;
    witness.close();
  }
  throw noListener();
}

function noListener() {
  return new DeviceError('Probe could not listen on this Mac to check the network limits of the emulator');
}

async function listen(family: keyof typeof LOOPBACK, port = 0): Promise<Witness> {
  let [arrivals, greetings] = [0, 0];
  const server = createServer((socket) => {
    arrivals += 1;
    socket.on('error', () => {}).setTimeout(SILENCE_MS, () => socket.destroy());
    socket.once('data', (bytes) => {
      if (bytes.toString('latin1').startsWith(GREETING)) greetings += 1;
      socket.destroy();
    });
  });
  server.listen({ host: LOOPBACK[family], port });
  await once(server, 'listening');
  const { port: opened } = server.address() as AddressInfo;
  return { port: opened, arrivals: () => arrivals, greetings: () => greetings, close: () => server.close() };
}

async function listenForDatagrams(): Promise<Witness> {
  let count = 0;
  const socket = createSocket('udp4');
  socket.on('message', () => (count += 1));
  socket.bind({ address: LOOPBACK.ipv4, port: 0 });
  await once(socket, 'listening');
  return { port: socket.address().port, arrivals: () => count, greetings: () => count, close: () => socket.close() };
}
