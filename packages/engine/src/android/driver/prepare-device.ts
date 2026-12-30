// From an APK to a running emulator with the app installed. Private copies of the installed SDK and Java, a new AVD,
// a private ADB server on its own port, and nothing downloaded. Refused builds never reach the emulator.
import { constants } from 'node:fs';
import { chmod, copyFile, mkdir, stat, statfs, symlink } from 'node:fs/promises';
import path from 'node:path';
import type { AndroidBuild } from '@probe/contract';
import { findAndroidTools } from '../../../../../eval/android/android-tools.ts';
import { inspectApk } from '../../../../../eval/android/inspect-apk.ts';
import { runAdb, runOnDevice } from '../../../../../eval/android/ownership/adb-server.ts';
import { IMAGE, createDevice } from '../../../../../eval/android/ownership/emulator.ts';
import { digestFiles } from '../../../../../eval/android/ownership/identity.ts';
import { requireQuietHost } from '../../../../../eval/android/ownership/preflight.ts';
import { createPrivateVolume } from '../../../../../eval/android/ownership/private-volume.ts';
import { PROBE_TOOLS, cloneFolder, cloneJava, readVersion } from '../../../../../eval/android/ownership/setup.ts';
import {
  type Side,
  avdFolderOf,
  createFolders,
  describeSides,
  homeOf,
  portsOfSlot,
  sdkOf,
  temporaryOf,
} from '../../../../../eval/android/ownership/side.ts';
import type { AppNetwork } from '../app-network.ts';
import { androidAddress } from '../android-project.ts';
import type { SavedUser } from '../device.ts';
import { unsealBaseline } from './device-disk.ts';
import { DeviceError } from './device-error.ts';
import { Guest, type GuestHooks } from './guest.ts';
import { buildScreenReader } from './screen-reader.ts';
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
  guest: Guest;
  /** What it shows can then take longer to arrive. */
  isOnline: boolean;
  /** The program that reads the screen, for the device. */
  readerProgram: string;
  /** Puts this build on the device again, over an older one of a saved user. */
  update: () => Promise<void>;
}

interface DeviceInput {
  runFolder: string;
  apk: string;
  network: AppNetwork;
  sdk: string;
  javaHome: string;
  user?: SavedUser;
  /** For a person who signs in. */
  isVisible?: boolean;
}

interface Hooks extends GuestHooks {
  /** Called once this Mac was found free of other Android tools. */
  watchForStrangers: () => void;
}

export async function prepareDevice(input: DeviceInput, hooks: Hooks): Promise<PreparedDevice> {
  const { runFolder, network, user, isVisible = false } = input;
  const side = describeSide(runFolder, network.localPorts);
  hooks.enterStep('checking this Mac');
  await requireFreeSpace(runFolder);
  await requireQuietHost(runFolder, portsOfSlot(side));
  hooks.watchForStrangers();
  hooks.enterStep('inspecting the APK');
  const stagedApk = await stageApk(input.apk, runFolder);
  const build = await inspectBuild(stagedApk, input);
  if (user) requireSameOrigin(user, build);
  const readerProgram = await buildScreenReader(
    runFolder,
    path.join(runFolder, 'java'),
    path.join(runFolder, 'tools', BUILD_TOOLS),
  );
  hooks.enterStep('copying the emulator');
  await copyDeviceTools(side, input.sdk, isVisible || !!user);
  if (user) {
    hooks.enterStep('opening the saved sign-in');
    await unsealBaseline(side, user);
  }
  const guest = new Guest(side, network, hooks);
  await guest.start({ isVisible });
  hooks.enterStep('installing the app');
  const update = () => install(side, stagedApk, build);
  if (!user) await requireNewName(side, build);
  await update();
  if (!user) await guest.waitForGoogleServices();
  guest.startSiteList();
  const { launcher, isTestOnly: _, ...identity } = build;
  return { side, build: identity, launcher, guest, isOnline: network.hasInternet, readerProgram, update };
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

async function inspectBuild(stagedApk: string, { runFolder, network, sdk, javaHome }: DeviceInput) {
  const [tools, java, scratch] = ['tools', 'java', 'scratch'].map((name) => path.join(runFolder, name)) as [
    string,
    string,
    string,
  ];
  await mkdir(scratch, { mode: 0o700 });
  await cloneJava(javaHome, java);
  for (const part of [BUILD_TOOLS, await findCommandLineTools(sdk)]) await clonePart(sdk, tools, part);
  const inspection = await inspectApk(stagedApk, await findAndroidTools(tools, java, scratch), scratch);
  return requireEligibleBuild(inspection, network.localPorts.length > 0);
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

/** `isPrivate`: somebody's sign-in will be on the disk. */
async function copyDeviceTools(side: Side, sdk: string, isPrivate: boolean) {
  for (const [part, expected] of Object.entries(PINNED)) {
    const found = await readVersion(path.join(sdk, part));
    if (found !== expected) throw new DeviceError(`Needs ${part} ${expected}, found ${found ?? 'none'}`);
  }
  if (isPrivate) {
    await mkdir(side.folder, { recursive: true, mode: 0o700 });
    await createPrivateVolume(avdFolderOf(side));
    // A crashed emulator would leave its memory in one of these.
    for (const folder of [homeOf(side), temporaryOf(side)]) {
      const inVolume = path.join(avdFolderOf(side), `private-${path.basename(folder)}`);
      await mkdir(inVolume, { mode: 0o700 });
      await symlink(inVolume, folder);
    }
  }
  await createFolders(side);
  for (const part of Object.keys(PINNED)) await clonePart(sdk, sdkOf(side), part);
  await mkdir(path.join(sdkOf(side), 'platforms'));
  await runAdb(side, ['keygen', path.join(homeOf(side), '.android', 'adbkey')]);
  await createDevice(side);
}

async function requireNewName(side: Side, { packageName }: EligibleBuild) {
  const packages = await runOnDevice(side, ['shell', 'pm', 'list', 'packages']);
  if (packages.split(/\r?\n/).includes(`package:${packageName}`)) {
    throw new DeviceError('This build has the name of an app that belongs to Android');
  }
}

/** Keeps the data of an older build, like an update on a phone. */
async function install(side: Side, stagedApk: string, { digest, isTestOnly }: EligibleBuild) {
  if ((await digestFiles([stagedApk])) !== digest) throw new DeviceError('The private copy of the APK changed');
  // An incremental install would leave a helper process of ADB running.
  const options = ['--no-incremental', '-r', ...(isTestOnly ? ['-t'] : [])];
  await runOnDevice(side, ['install', ...options, stagedApk]).catch((error: { stderr?: unknown }) => {
    if (!String(error.stderr).includes('INSTALL_FAILED_VERSION_DOWNGRADE')) throw error;
    throw new DeviceError('This build is older than the one the user signed in on. Sign in again on this build');
  });
}

/** The state of a device can only be read by the versions that wrote it. */
export const TOOLS = Object.entries(PINNED).join(' ');

/** Before the state of the user is opened. */
function requireSameOrigin({ signs, appAddress }: SavedUser, build: EligibleBuild) {
  if (appAddress !== androidAddress(build))
    throw new DeviceError('The saved user belongs to another app, or to a build of another signer');
  if (signs.tools !== TOOLS)
    throw new DeviceError('This user was saved with another version of the emulator. Sign in again from New session');
}
