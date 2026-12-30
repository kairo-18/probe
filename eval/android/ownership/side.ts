// One side of the experiment: its own SDK copy, home, ADB key, server port and device ports.
// "probe" is set up the way the plan wants Probe to be. "neighbour" stands in for a developer's own tools.
import { chmod, copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export interface Side {
  name: 'probe' | 'neighbour';
  /** Every program this side starts is a file in here. That is what makes a process ours. */
  folder: string;
  serverPort: number;
  consolePort: number;
  grpcPort: number;
  netsimPort: number;
  /** Ports of the experiment's own devices. A server may reach these and nothing else. */
  devicePorts: number[];
  /** Whether its server looks for emulators by itself, as a developer's server does. */
  isScanning: boolean;
  /** False only next to a real Studio, where the settings have to hold without the wall around the default server. */
  isWalled: boolean;
}

export interface SidePair {
  probe: Side;
  neighbour: Side;
}

/** ADB looks for emulators on the odd ports 5555 to 5585. The neighbour's device sits inside that range. */
const NEIGHBOUR_CONSOLE_PORT = 5580;
export const FIRST_PORT = 16_100;
const SLOT_SIZE = 20;
/** Two servers, two gRPC ports, driver and forwards on 4 to 6, controls on 7 and 8, netsimd on 10 and 11. */
const USED_PORTS = 12;

/** `slot` keeps cases that run at the same time apart. Slots differ by more ports than one uses, so nothing overlaps. */
export function describeSides(folder: string, slot: number, probeConsolePort: number): SidePair {
  const firstPort = FIRST_PORT + slot * SLOT_SIZE;
  const devicePorts = [probeConsolePort + 1, NEIGHBOUR_CONSOLE_PORT + 1];
  return {
    probe: {
      name: 'probe',
      folder: path.join(folder, 'probe'),
      serverPort: firstPort,
      consolePort: probeConsolePort,
      grpcPort: firstPort + 1,
      netsimPort: firstPort + 10,
      devicePorts,
      isScanning: false,
      isWalled: true,
    },
    neighbour: {
      name: 'neighbour',
      folder: path.join(folder, 'neighbour'),
      serverPort: firstPort + 2,
      consolePort: NEIGHBOUR_CONSOLE_PORT,
      grpcPort: firstPort + 3,
      netsimPort: firstPort + 11,
      devicePorts,
      isScanning: true,
      isWalled: true,
    },
  };
}

/** Everything that may be opened next to this side of Probe. The neighbour's device is on a port of a developer's. */
export function portsOfSlot(probe: Side) {
  const ownPorts = Array.from({ length: USED_PORTS }, (_, index) => probe.serverPort + index);
  return [...ownPorts, probe.consolePort, probe.consolePort + 1];
}

export const serialOf = (side: Pick<Side, 'consolePort'>) => `emulator-${side.consolePort}`;
export const sdkOf = (side: Side) => path.join(side.folder, 'sdk');
export const homeOf = (side: Side) => path.join(side.folder, 'home');
export const temporaryOf = (side: Side) => path.join(side.folder, 'tmp');
export const avdFolderOf = (side: Side) => path.join(side.folder, 'avd');
export const javaHomeOf = (side: Side) => path.join(side.folder, 'java');
export const adbOf = (side: Side) => path.join(sdkOf(side), 'platform-tools', 'adb');

/** Built from nothing, so no variable of the developer's shell gets through. */
export function environmentOf(side: Side): NodeJS.ProcessEnv {
  const home = homeOf(side);
  const temporary = temporaryOf(side);
  return {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
    // The emulator announces itself in a file below HOME, and shares /tmp/android-<user> between all emulators.
    HOME: home,
    USER: 'probe-g1',
    TMPDIR: temporary,
    ANDROID_TMP: temporary,
    ANDROID_HOME: sdkOf(side),
    ANDROID_SDK_ROOT: sdkOf(side),
    ANDROID_USER_HOME: path.join(home, '.android'),
    ANDROID_EMULATOR_HOME: path.join(home, '.android'),
    ANDROID_AVD_HOME: avdFolderOf(side),
    // Without this an emulator reports to the developer's server on 5037.
    ANDROID_ADB_SERVER_PORT: String(side.serverPort),
    // Should a netsimd start after all: its own default is one port for the whole Mac.
    NETSIM_HCI_PORT: String(side.netsimPort),
    // Off on both sides: this Mac's phones and network are not part of the experiment.
    ADB_USB: '0',
    ADB_MDNS: '0',
    ADB_MDNS_AUTO_CONNECT: '',
    ...(side.isScanning ? {} : { ADB_EMU: '0' }),
  };
}

export async function createFolders(side: Side) {
  for (const folder of [sdkOf(side), path.join(homeOf(side), '.android'), temporaryOf(side)]) {
    await mkdir(folder, { recursive: true, mode: 0o700 });
  }
  await mkdir(avdFolderOf(side), { recursive: true });
}

/** Node as a file of this side, so that a Node program is recognised like any other. */
export async function copyNode(side: Side) {
  const node = path.join(side.folder, 'node');
  await copyFile(process.execPath, node);
  await chmod(node, 0o700);
  return node;
}
