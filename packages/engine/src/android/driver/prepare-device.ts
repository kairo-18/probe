// From an APK to a running emulator with the app installed. Private copies of the installed SDK and Java, a new AVD,
// a private ADB server on its own port, and nothing downloaded. Refused builds never reach the emulator.
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import type { AndroidBuild } from '@probe/contract';
import { findAndroidTools } from '../../../../../eval/android/android-tools.ts';
import { inspectApk } from '../../../../../eval/android/inspect-apk.ts';
import {
  askToConnect,
  listsOnlyOwnDevice,
  runAdb,
  runOnDevice,
  startServer,
} from '../../../../../eval/android/ownership/adb-server.ts';
import { IMAGE, createDevice, startEmulator, waitForBoot } from '../../../../../eval/android/ownership/emulator.ts';
import { digestFiles } from '../../../../../eval/android/ownership/identity.ts';
import { requireQuietHost } from '../../../../../eval/android/ownership/preflight.ts';
import { PROBE_TOOLS, cloneFolder, cloneJava, readVersion } from '../../../../../eval/android/ownership/setup.ts';
import {
  type Side,
  createFolders,
  describeSides,
  homeOf,
  portsOfSlot,
  sdkOf,
} from '../../../../../eval/android/ownership/side.ts';
import { DeviceError } from './device-error.ts';
import { confineGuest, openWitnesses, proveWall, tryInShellOf } from './network-wall.ts';
import { type EligibleBuild, requireEligibleBuild } from './eligible-build.ts';

/** Outside 5554 to 5585, which every ADB server scans by itself. */
const CONSOLE_PORT = 5640;
const PINNED = { emulator: PROBE_TOOLS.emulator, 'platform-tools': PROBE_TOOLS.platformTools, [IMAGE]: '14' };
const BUILD_TOOLS = 'build-tools/36.0.0';
const COMMAND_LINE_TOOLS = { version: '19.0', parts: ['cmdline-tools/19.0', 'cmdline-tools/latest'] };
const MAX_APK_BYTES = 1024 ** 3;
const MIN_FREE_BYTES = 8 * 1024 ** 3;

export interface PreparedDevice {
  side: Side;
  build: AndroidBuild;
  launcher: string;
}

interface DeviceInput {
  runFolder: string;
  apk: string;
  localPorts: number[];
  sdk: string;
  javaHome: string;
}

interface Hooks {
  enterStep: (name: string) => void;
  giveUp: (reason: DeviceError) => void;
  /** Called once this Mac was found free of other Android tools. */
  watchForStrangers: () => void;
}

export async function prepareDevice(input: DeviceInput, hooks: Hooks): Promise<PreparedDevice> {
  const { runFolder, localPorts } = input;
  const side = describeSide(runFolder, localPorts);
  hooks.enterStep('checking this Mac');
  await requireFreeSpace(runFolder);
  await requireQuietHost(runFolder, portsOfSlot(side));
  hooks.watchForStrangers();
  hooks.enterStep('inspecting the APK');
  const stagedApk = await stageApk(input.apk, runFolder);
  const build = await inspectBuild(stagedApk, input);
  hooks.enterStep('copying the emulator');
  await copyDeviceTools(side, input.sdk);
  hooks.enterStep('starting the emulator');
  const witnesses = await openWitnesses(localPorts);
  try {
    await boot(side, confineGuest(side, [...localPorts, witnesses.allowed.port]), hooks.giveUp);
    hooks.enterStep('checking the network limits');
    await proveWall(tryInShellOf(side), witnesses);
  } finally {
    witnesses.closeOthers();
  }
  await settleDevice(side);
  await connectServers(side, localPorts);
  hooks.enterStep('installing the app');
  await install(side, stagedApk, build);
  const { launcher, isTestOnly: _, ...identity } = build;
  return { side, build: identity, launcher };
}

/** The setup that G1 measured, reaching no device but its own. Its ADB server also passes on the app's own servers. */
function describeSide(runFolder: string, localPorts: number[]): Side {
  const { probe } = describeSides(runFolder, 0, CONSOLE_PORT);
  return { ...probe, devicePorts: [CONSOLE_PORT + 1, ...localPorts] };
}

async function requireFreeSpace(folder: string) {
  const { bavail, bsize } = await statfs(folder);
  if (bavail * bsize < MIN_FREE_BYTES) throw new DeviceError('An emulator needs 8 GB of free disk space');
}

/** Everything after this is about the private copy, so later changes to the file have no effect. */
async function stageApk(apk: string, runFolder: string) {
  const file = await stat(apk).catch(() => null);
  if (!file?.isFile()) throw new DeviceError('The APK is not a readable file');
  if (file.size > MAX_APK_BYTES) throw new DeviceError('The APK is larger than 1 GB');
  const stagedApk = path.join(runFolder, 'app.apk');
  await copyFile(apk, stagedApk, constants.COPYFILE_EXCL).catch(() => {
    throw new DeviceError('The APK is not a readable file');
  });
  const staged = await stat(stagedApk).catch(() => null);
  if (!staged?.isFile() || staged.size > MAX_APK_BYTES) throw new DeviceError('The APK is larger than 1 GB');
  await chmod(stagedApk, 0o400);
  return stagedApk;
}

async function inspectBuild(stagedApk: string, { runFolder, localPorts, sdk, javaHome }: DeviceInput) {
  const [tools, java, scratch] = ['tools', 'java', 'scratch'].map((name) => path.join(runFolder, name)) as [
    string,
    string,
    string,
  ];
  await mkdir(scratch, { mode: 0o700 });
  await cloneJava(javaHome, java);
  for (const part of [BUILD_TOOLS, await findCommandLineTools(sdk)]) await clonePart(sdk, tools, part);
  const inspection = await inspectApk(stagedApk, await findAndroidTools(tools, java, scratch), scratch);
  return requireEligibleBuild(inspection, localPorts.length > 0);
}

async function findCommandLineTools(sdk: string) {
  for (const part of COMMAND_LINE_TOOLS.parts) {
    if ((await readVersion(path.join(sdk, part))) === COMMAND_LINE_TOOLS.version) return part;
  }
  throw new DeviceError(`Needs Android command-line tools ${COMMAND_LINE_TOOLS.version}`);
}

async function clonePart(sdk: string, target: string, part: string) {
  const isInstalled = await stat(path.join(sdk, part)).then(
    (entry) => entry.isDirectory(),
    () => false,
  );
  if (!isInstalled) throw new DeviceError(`The Android SDK has no ${part}`);
  await cloneFolder(path.join(sdk, part), path.join(target, part));
}

async function copyDeviceTools(side: Side, sdk: string) {
  for (const [part, expected] of Object.entries(PINNED)) {
    const found = await readVersion(path.join(sdk, part));
    if (found !== expected) throw new DeviceError(`Needs ${part} ${expected}, found ${found ?? 'none'}`);
  }
  await createFolders(side);
  for (const part of Object.keys(PINNED)) await clonePart(sdk, sdkOf(side), part);
  await mkdir(path.join(sdkOf(side), 'platforms'));
  await runAdb(side, ['keygen', path.join(homeOf(side), '.android', 'adbkey')]);
  await createDevice(side);
}

async function boot(side: Side, wall: string, giveUp: Hooks['giveUp']) {
  const server = await startServer(side);
  server.once('exit', () => giveUp(new DeviceError('The private ADB server ended')));
  const emulator = startEmulator(side, wall);
  emulator.once('exit', () => giveUp(new DeviceError('The emulator ended')));
  const introduction = introduceEmulator(side);
  try {
    await waitForBoot(side, emulator);
  } finally {
    clearInterval(introduction);
  }
  if (!(await listsOnlyOwnDevice(side))) throw new DeviceError('The private ADB server lists another device');
}

/** An emulator tells its ADB server that it exists. The wall stops it, so Probe says it instead. */
function introduceEmulator(side: Side) {
  return setInterval(() => void askToConnect(side), 2000);
}

/** `localhost` in the app is the device itself. This is what React Native and others use to reach their server. */
async function connectServers(side: Side, localPorts: number[]) {
  if (localPorts.length === 0) return goOffline(side);
  for (const port of localPorts) await runOnDevice(side, ['reverse', `tcp:${port}`, `tcp:${port}`]);
}

/** Awake, upright and without animations, which the screen reader would wait for. */
async function settleDevice(side: Side) {
  const settings = [
    ['global', 'window_animation_scale', '0'],
    ['global', 'transition_animation_scale', '0'],
    ['global', 'animator_duration_scale', '0'],
    ['system', 'accelerometer_rotation', '0'],
  ];
  for (const setting of settings) await runOnDevice(side, ['shell', 'settings', 'put', ...setting]);
  await runOnDevice(side, ['shell', 'svc', 'power', 'stayon', 'true']);
  await runOnDevice(side, ['shell', 'wm', 'dismiss-keyguard']);
  await removeScreenKeyboard(side);
  // Android would warn about a network without internet, over the app.
  await runOnDevice(side, ['shell', 'settings', 'put', 'global', 'captive_portal_mode', '0']);
}

/** The app can then tell that it is offline, as it would on a phone. The wall does not depend on this. */
async function goOffline(side: Side) {
  await runOnDevice(side, ['shell', 'cmd', 'connectivity', 'airplane-mode', 'enable']);
  const airplaneMode = await runOnDevice(side, ['shell', 'cmd', 'connectivity', 'airplane-mode']);
  if (airplaneMode !== 'enabled') throw new DeviceError('The emulator did not go offline');
}

/** Probe types like a connected keyboard. The one on the screen would cover controls, and the picture of the app. */
async function removeScreenKeyboard(side: Side) {
  const names = await runOnDevice(side, ['shell', 'ime', 'list', '-a', '-s']);
  const packages = new Set([...names.matchAll(/^([\w.]+)\//gm)].map(([, name]) => name!));
  for (const name of packages) await runOnDevice(side, ['shell', 'pm', 'disable-user', '--user', '0', name]);
}

async function install(side: Side, stagedApk: string, { packageName, digest, isTestOnly }: EligibleBuild) {
  const packages = await runOnDevice(side, ['shell', 'pm', 'list', 'packages']);
  if (packages.split(/\r?\n/).includes(`package:${packageName}`)) {
    throw new DeviceError('This build has the name of an app that belongs to Android');
  }
  if ((await digestFiles([stagedApk])) !== digest) throw new DeviceError('The private copy of the APK changed');
  // An incremental install would leave a helper process of ADB running.
  const options = ['--no-incremental', ...(isTestOnly ? ['-t'] : [])];
  await runOnDevice(side, ['install', ...options, stagedApk]);
}
