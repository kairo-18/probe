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

/** How the device names this Mac's loopback, by IP version. */
const THIS_MAC = { ipv4: '10.0.2.2', ipv6: 'fec0::2' };
const LOOPBACK = { ipv4: '127.0.0.1', ipv6: '::1' };
const NETWORK_ATTEMPTS = 20;
const ARRIVAL_MS = 300;

/**
 * `ports` are the only ones the device can open a connection to, and only on this Mac.
 * The rules are complete by themselves: an `allow` with a filter, taken over from another profile, would win over the
 * `deny` here wherever it stands. Other ports of the emulator itself are refused too, such as its console, and so is
 * the ADB server, where an app could give commands to the device.
 */
export function confineGuest(side: Side, ports: number[]) {
  return [
    ...confineFiles(side),
    '(deny network-outbound)',
    // Without its ADB server the emulator would start one, which looks like a tool of the developer.
    `(deny process-exec (literal ${JSON.stringify(adbOf(side))}))`,
    ...ports.map((port) => `(allow network-outbound (remote ip "localhost:${port}"))`),
  ].join('\n');
}

/** Listeners of Probe, one that the device may reach and three that it may not. */
export async function openWitnesses() {
  const [allowed, tcp, tcp6] = await Promise.all([listen('ipv4'), listen('ipv4'), listen('ipv6')]);
  const udp = await listenForDatagrams();
  // The allowed one stays open until this process ends, so that no other program can get its port.
  return { allowed, tcp, tcp6, udp, closeOthers: () => [tcp, tcp6, udp].forEach((witness) => witness.close()) };
}

export type Witnesses = Awaited<ReturnType<typeof openWitnesses>>;

/**
 * Tries the wall from inside the device, before any app is installed. The witnesses decide, not the device.
 * Without an arrival at the allowed one, silence at the others would prove nothing.
 */
export async function proveWall(side: Side, { allowed, tcp, tcp6, udp }: Witnesses) {
  await waitForArrival(side, allowed);
  for (const [host, witness] of [
    [THIS_MAC.ipv4, tcp],
    [THIS_MAC.ipv6, tcp6],
  ] as const) {
    await tryFrom(side, `nc -w 2 ${host} ${witness.port}`);
  }
  await tryFrom(side, `nc -u -w 1 ${THIS_MAC.ipv4} ${udp.port}`);
  await sleep(ARRIVAL_MS);
  if ([tcp, tcp6, udp].some(({ arrivals }) => arrivals() > 0))
    throw new DeviceError('The emulator reached a port that it must not reach, so Probe did not start the app');
}

/** The network of the device comes up a few seconds after it has started. */
async function waitForArrival(side: Side, allowed: Witness) {
  for (let attempt = 0; attempt < NETWORK_ATTEMPTS; attempt += 1) {
    await tryFrom(side, `nc -w 2 ${THIS_MAC.ipv4} ${allowed.port}`);
    if (allowed.arrivals() > 0) return;
    await sleep(ARRIVAL_MS * 3);
  }
  throw new DeviceError('The network limits of the emulator could not be checked, so Probe did not start the app');
}

/** A refused connection is an ordinary answer here. */
async function tryFrom(side: Side, command: string) {
  await runOnDevice(side, ['shell', `echo probe | timeout 4 ${command}; true`]);
}

interface Witness {
  port: number;
  arrivals: () => number;
  close: () => void;
}

async function listen(family: keyof typeof LOOPBACK): Promise<Witness> {
  let count = 0;
  const server = createServer((socket) => {
    count += 1;
    socket.on('error', () => {});
    socket.destroy();
  });
  server.listen({ host: LOOPBACK[family], port: 0 });
  await once(server, 'listening');
  return { port: (server.address() as AddressInfo).port, arrivals: () => count, close: () => server.close() };
}

async function listenForDatagrams(): Promise<Witness> {
  let count = 0;
  const socket = createSocket('udp4');
  socket.on('message', () => (count += 1));
  socket.bind({ address: LOOPBACK.ipv4, port: 0 });
  await once(socket, 'listening');
  return { port: socket.address().port, arrivals: () => count, close: () => socket.close() };
}
