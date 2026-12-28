// Who is on the other side: the test account's own Studio, ADB server and emulator, or something that must be left alone.
// Only reads: the process list, open ports, and the server over the plain protocol.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { SetupError } from '../setup-error.ts';
import { type Inventory, readInventory } from './adb-server.ts';
import type { StudioIdentity } from './evidence.ts';
import { digestFiles } from './identity.ts';
import { type RunningProcess, findForeignTools, isInside, listListeners, listProcesses } from './processes.ts';
import { readVersion } from './setup.ts';

export const STUDIO_PORT = 5037;

export interface TestStudio {
  app: string;
  sdk: string;
}

export interface StudioState {
  studio: RunningProcess;
  server: RunningProcess;
  emulator: RunningProcess;
  serial: string;
  inventory: Inventory;
}

interface Snapshot {
  processes: RunningProcess[];
  listeners: Map<number, Set<number>>;
}

export const adbOfStudio = ({ sdk }: TestStudio) => path.join(sdk, 'platform-tools', 'adb');

/** Null while something is still missing. Throws as soon as something is there that does not belong to the test. */
export async function readStudio(expected: TestStudio, runFolder: string, probeSerial: string) {
  const [processes, listeners] = await Promise.all([listProcesses(), listListeners()]);
  const snapshot = { processes, listeners };
  // The server is not even asked for its devices before it is known to be the one of the test.
  const programs = findPrograms(expected, snapshot, runFolder);
  if (!programs) return null;
  const inventory = await readInventory(STUDIO_PORT).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ECONNREFUSED') return null;
    throw error;
  });
  const device = inventory && findDevice(expected, snapshot, inventory, probeSerial);
  return device ? { ...programs, ...device, inventory } : null;
}

export function findPrograms(expected: TestStudio, { processes, listeners }: Snapshot, runFolder: string) {
  const strangers = findForeignTools(processes, runFolder).filter(
    ({ program }) => !isInside(program, expected.app) && !isInside(program, expected.sdk),
  );
  if (strangers.length > 0) throw Error('The check met Android tools that are not part of the test');
  const studios = processes.filter(
    ({ program, isIdentified }) => isIdentified && program === path.join(expected.app, 'Contents/MacOS/studio'),
  );
  if (studios.length > 1) throw Error('The check met more than one Studio');
  const server = findListener(STUDIO_PORT, { processes, listeners });
  if (server && server.program !== adbOfStudio(expected)) throw Error('The default server is not the one of the test');
  return studios[0] && server ? { studio: studios[0], server } : null;
}

export function findDevice(expected: TestStudio, snapshot: Snapshot, inventory: Inventory, probeSerial: string) {
  const { devices, forwards } = inventory;
  // The device of Probe in this list is a finding, which the steps report under its own name.
  const others = devices.filter(({ serial }) => serial !== probeSerial);
  const ports = others.map(({ serial }) => Number(/^emulator-(55[5-8]\d)$/.exec(serial)?.[1]));
  const isTestDevice = (port: number) => port >= 5554 && port <= 5584 && port % 2 === 0;
  if (others.length > 1 || !ports.every(isTestDevice)) throw Error('The default server lists an unknown device');
  const [device, consolePort] = [others[0], ports[0]];
  if (forwards.some((forward) => forward.split(' ')[0] !== device?.serial)) {
    throw Error('The default server lists an unknown forward');
  }
  if (!device || !consolePort || device.state !== 'device') return null;
  const emulator = findListener(consolePort + 1, snapshot);
  if (emulator && !isEmulatorOf(expected, emulator)) throw Error('The device of Studio is not an emulator of the test');
  return emulator ? { emulator, serial: device.serial } : null;
}

function isEmulatorOf({ sdk }: TestStudio, { program }: RunningProcess) {
  return isInside(program, path.join(sdk, 'emulator')) && path.basename(program).startsWith('qemu-system-');
}

function findListener(port: number, { processes, listeners }: Snapshot) {
  const pids = [...(listeners.get(port) ?? [])];
  if (pids.length > 1) throw Error('The check met two programs on one port');
  // One that is not identified yet counts as missing, which only means another look.
  return processes.find(({ pid, isIdentified }) => isIdentified && pid === pids[0]);
}

export async function readStudioIdentity({ app, sdk }: TestStudio): Promise<Omit<StudioIdentity, 'adbProtocol'>> {
  const text = await readFile(path.join(app, 'Contents/Resources/product-info.json'), 'utf8').catch(() => '{}');
  const { version, buildNumber, productCode } = JSON.parse(text) as Record<string, unknown>;
  const platformTools = await readVersion(path.join(sdk, 'platform-tools'));
  const isText = (value: unknown): value is string => typeof value === 'string' && /^[\w. -]{1,80}$/.test(value);
  if (productCode !== 'AI' || !isText(version) || !isText(buildNumber) || !platformTools) {
    throw new SetupError('The version of Android Studio or of its platform tools cannot be read');
  }
  return { version, build: buildNumber, platformTools, adbDigest: await digestFiles([adbOfStudio({ app, sdk })]) };
}
