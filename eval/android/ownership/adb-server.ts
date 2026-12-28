// ADB servers of the experiment. State is read over the plain protocol: the adb program would start a missing
// server, and stop one of another version.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { promisify } from 'node:util';
import { confineAdb } from './confinement.ts';
import { type Side, adbOf, environmentOf, serialOf } from './side.ts';
import { waitUntil } from './wait-until.ts';
import { pauseFor, work } from './work.ts';

const run = promisify(execFile);
const ANSWER_TIMEOUT_MS = 3000;
const COMMAND_TIMEOUT_MS = 60_000;
const DEVICE_STATE =
  /^(device|offline|unauthorized|authorizing|connecting|recovery|sideload|rescue|bootloader|host|detached)$/;

export interface Device {
  serial: string;
  state: string;
  transportId: string;
}

export interface Inventory {
  protocol: string;
  devices: Device[];
  forwards: string[];
}

export async function startServer(side: Side, extraEnv: NodeJS.ProcessEnv = {}): Promise<ChildProcess> {
  work.signal.throwIfAborted();
  const server = spawn(
    '/usr/bin/sandbox-exec',
    ['-p', confineAdb(side), adbOf(side), '-L', `tcp:${side.serverPort}`, 'server', 'nodaemon'],
    { env: { ...environmentOf(side), ...extraEnv }, cwd: side.folder, stdio: 'ignore' },
  );
  await waitUntil(`the ${side.name} server`, 10_000, async () => {
    if (hasEnded(server)) throw Error(`the ${side.name} server ended`);
    return readInventory(side.serverPort).then(
      () => true,
      () => false,
    );
  });
  return server;
}

/** The way a developer or Studio restarts it: with its own client, on its own port. */
export async function killServer(side: Side, server: ChildProcess) {
  await runAdb(side, ['kill-server']);
  await waitUntil(`the end of the ${side.name} server`, 10_000, async () => hasEnded(server));
}

export function hasEnded(child: ChildProcess) {
  return child.exitCode !== null || child.signalCode !== null;
}

export async function readInventory(port: number): Promise<Inventory> {
  const [protocol, devices, forwards] = await Promise.all([
    askServer(port, 'host:version'),
    askServer(port, 'host:devices-l'),
    askServer(port, 'host:list-forward'),
  ]);
  if (!/^[\da-f]{4}$/i.test(protocol)) throw Error('The ADB server gave no valid version');
  return { protocol, devices: parseDevices(devices), forwards: parseForwards(forwards) };
}

/** Refuses the whole list when one row is unclear: a device left out would look like isolation. */
export function parseDevices(text: string): Device[] {
  const devices = splitRows(text).map(parseDevice);
  for (const field of ['serial', 'transportId'] as const) {
    if (new Set(devices.map((device) => device[field])).size !== devices.length) throw unclearList();
  }
  return devices;
}

function parseDevice(row: string): Device {
  const [serial = '', state = '', ...details] = row.trimEnd().split(/\s+/);
  const transports = details.filter((detail) => detail.startsWith('transport_id:'));
  const transportId = /^transport_id:(\d+)$/.exec(transports[0] ?? '')?.[1];
  if (!serial || !DEVICE_STATE.test(state) || transports.length !== 1 || !transportId) throw unclearList();
  return { serial, state, transportId };
}

export function parseForwards(text: string) {
  const rows = splitRows(text);
  if (rows.some((row) => !/^\S+ \S+ \S+$/.test(row))) throw unclearList();
  return rows.sort();
}

/** Every row ends with a line break. Without the last one, the list was cut off. */
function splitRows(text: string) {
  if (text !== '' && !text.endsWith('\n')) throw unclearList();
  return text.split('\n').filter((row) => row.trim() !== '');
}

function unclearList() {
  return Error('The ADB server gave an unclear list');
}

/** One request per connection. The answer is OKAY, four hexadecimal digits of length, and the text. */
export function askServer(port: number, service: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = connect({ port, host: '127.0.0.1' }, () => {
      socket.write(Buffer.byteLength(service).toString(16).padStart(4, '0') + service);
    });
    socket.setTimeout(ANSWER_TIMEOUT_MS, () => socket.destroy(Error('The ADB server did not answer')));
    socket.on('data', (chunk) => {
      chunks.push(chunk);
      try {
        const answer = readAnswer(Buffer.concat(chunks));
        if (answer === undefined) return;
        resolve(answer);
        socket.destroy();
      } catch (error) {
        socket.destroy(error as Error);
      }
    });
    socket.on('error', reject);
    socket.on('close', () => reject(Error('The ADB server closed the connection')));
  });
}

export function readAnswer(bytes: Buffer): string | undefined {
  if (bytes.length < 4) return undefined;
  if (bytes.toString('latin1', 0, 4) !== 'OKAY') throw Error('The ADB server refused the request');
  if (bytes.length < 8) return undefined;
  const digits = bytes.toString('latin1', 4, 8);
  if (!/^[\da-f]{4}$/i.test(digits)) throw Error('The ADB server gave an invalid length');
  const end = 8 + Number.parseInt(digits, 16);
  if (bytes.length > end) throw Error('The ADB server sent more than it announced');
  return bytes.length < end ? undefined : bytes.toString('utf8', 8, end);
}

/** The server is always named, never the default one. */
export async function runAdb(side: Side, args: string[]) {
  const command = ['-p', confineAdb(side), adbOf(side), '-P', String(side.serverPort), ...args];
  const options = { env: environmentOf(side), cwd: side.folder, timeout: COMMAND_TIMEOUT_MS, signal: work.signal };
  return (await run('/usr/bin/sandbox-exec', command, options)).stdout.trim();
}

/** The device is always named, never the first one. */
export function runOnDevice(side: Side, args: string[]) {
  return runAdb(side, ['-s', serialOf(side), ...args]);
}

/** False when the port is taken, and only then: any other failure would look like a conflict. Never replaces a forward. */
export async function tryForward(side: Side, localPort: number, devicePort: number) {
  return runOnDevice(side, ['forward', '--no-rebind', `tcp:${localPort}`, `tcp:${devicePort}`]).then(
    () => true,
    (error: { stderr?: unknown }) => {
      if (/cannot (re)?bind/.test(String(error.stderr))) return false;
      throw error;
    },
  );
}

/** What a server with these settings finds by itself. */
export async function listSeenBy(side: Side, extraEnv: NodeJS.ProcessEnv = {}) {
  const server = await startServer(side, extraEnv);
  await waitForScan();
  const { devices } = await readInventory(side.serverPort);
  await killServer(side, server);
  return Object.fromEntries(devices.map(({ serial, state }) => [serial, state]));
}

/** Long enough for a scan to end. The positive controls show that a scan takes less. */
export function waitForScan() {
  return pauseFor(5000);
}

export async function listsOnlyOwnDevice(side: Side) {
  const { devices } = await readInventory(side.serverPort);
  return devices.length === 1 && devices.every((device) => isReady(device, side));
}

export function isReady({ serial, state }: Device, side: Side) {
  return serial === serialOf(side) && state === 'device';
}

/** What an emulator says to its server when it starts. */
export async function askToConnect(side: Side) {
  // The server acts on this request without an answer.
  await askServer(side.serverPort, `host:emulator:${side.consolePort + 1}`).catch(() => {});
}

export function waitForOwnDevice(side: Side) {
  return waitUntil(`the ${side.name} device to come back`, 30_000, async () => {
    const { devices } = await readInventory(side.serverPort);
    return devices.some((device) => isReady(device, side));
  });
}
