// The run folder with a private copy of every tool. The developer's SDK is read once, and never run.
import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { SetupError } from '../setup-error.ts';
import { IMAGE, createDevice } from './emulator.ts';
import { isRealPathInside } from './run-folder.ts';
import { type Side, copyNode, createFolders, homeOf, javaHomeOf, sdkOf } from './side.ts';
import { recordAdbCalls } from './adb-recorder.ts';
import { runAdb } from './adb-server.ts';
import type { DriverPrograms } from './appium-session.ts';
import { work } from './work.ts';

const run = promisify(execFile);
const PINNED = { emulator: '36.1.9', 'platform-tools': '36.0.0', [IMAGE]: '14', 'build-tools/36.0.0': '36.0.0' };
/** What Probe's side runs. prepareTools refuses anything else. */
export const PROBE_TOOLS = {
  emulator: PINNED.emulator,
  image: 'android-34 google_apis_playstore arm64-v8a r14',
  platformTools: PINNED['platform-tools'],
};
const FIXTURE_BUILDER = path.resolve(import.meta.dirname, '../../../fixtures/android/build.ts');

export interface Tools {
  runFolder: string;
  /** A private copy of the developer's SDK parts, which the sides copy again. */
  sdk: string;
  otherPlatformTools: string;
  otherVersion: string;
  /** A private copy too: only a program inside the run folder is found when it stays behind. */
  javaHome: string;
  appium: string | null;
}

export async function prepareTools(
  runFolder: string,
  given: { sdk: string; otherPlatformTools: string; javaHome: string; appium: string | null },
): Promise<Tools> {
  for (const [part, expected] of Object.entries(PINNED)) await requireVersion(path.join(given.sdk, part), expected);
  const otherVersion = await readVersion(given.otherPlatformTools);
  if (!otherVersion) throw new SetupError('--other-platform-tools is not a platform-tools folder');
  if (otherVersion === PINNED['platform-tools']) throw new SetupError('Pass platform-tools of another version');
  const sdk = path.join(runFolder, 'sdk');
  for (const part of [...Object.keys(PINNED), 'platforms/android-36']) await clone(given.sdk, sdk, part);
  const otherPlatformTools = path.join(runFolder, 'other-platform-tools');
  await cloneFolder(given.otherPlatformTools, otherPlatformTools);
  const javaHome = path.join(runFolder, 'java');
  await cloneJava(given.javaHome, javaHome);
  return { ...given, runFolder, sdk, otherPlatformTools, otherVersion, javaHome };
}

/** The sandbox refuses /Users, and the watchdog finds a program by its folder. A copy satisfies both. */
export async function cloneJava(from: string, to: string) {
  const original = await realpath(from).catch(() => {
    throw new SetupError('JAVA_HOME is not a folder');
  });
  await cloneFolder(original, to);
  if (!(await isRealPathInside(path.join(to, 'bin/java'), to))) {
    throw new SetupError('JAVA_HOME has no bin/java of its own');
  }
}

async function requireVersion(folder: string, expected: string) {
  const found = await readVersion(folder);
  if (found !== expected) {
    throw new SetupError(`Needs ${path.basename(folder)} ${expected}, found ${found ?? 'none'}`);
  }
}

export async function readVersion(folder: string) {
  const properties = await readFile(path.join(folder, 'source.properties'), 'utf8').catch(() => '');
  return /^Pkg\.Revision=\s*([\d.]{1,20})\s*$/m.exec(properties)?.[1];
}

function clone(from: string, to: string, part: string) {
  return cloneFolder(path.join(from, part), path.join(to, part));
}

/** Copy on write: takes no space and leaves the original alone. */
export async function cloneFolder(from: string, to: string) {
  await mkdir(path.dirname(to), { recursive: true });
  await run('/bin/cp', ['-cR', from, to], { signal: work.signal });
}

export async function prepareSide(side: Side, tools: Tools) {
  await prepareServer(side, tools);
  await clone(tools.sdk, sdkOf(side), 'emulator');
  await clone(tools.sdk, sdkOf(side), IMAGE);
  await mkdir(path.join(sdkOf(side), 'platforms'));
  await createDevice(side);
}

/** Enough for a server with a key of its own, without a device. */
export async function prepareServer(side: Side, tools: Tools) {
  await createFolders(side);
  const platformTools = side.name === 'probe' ? path.join(tools.sdk, 'platform-tools') : tools.otherPlatformTools;
  await cloneFolder(platformTools, path.join(sdkOf(side), 'platform-tools'));
  await runAdb(side, ['keygen', path.join(homeOf(side), '.android', 'adbkey')]);
}

/** What only the driver needs. Its programs are files of this side, like all others. */
export async function prepareAppium(side: Side, tools: Tools): Promise<DriverPrograms> {
  await clone(tools.sdk, sdkOf(side), 'build-tools/36.0.0');
  await cloneFolder(tools.appium!, path.join(side.folder, 'appium'));
  await recordAdbCalls(side);
  await cloneJava(tools.javaHome, javaHomeOf(side));
  return { node: await copyNode(side), javaHome: javaHomeOf(side) };
}

/** Built with the private copy, so that not even the build tools write to the developer's SDK. */
export async function buildFixture(tools: Tools) {
  const out = path.join(tools.runFolder, 'fixture');
  const env = { PATH: '/usr/bin:/bin', ANDROID_HOME: tools.sdk, JAVA_HOME: tools.javaHome };
  await run(process.execPath, [FIXTURE_BUILDER, '--out', out], { env, signal: work.signal });
  return path.join(out, 'fixture-broken.apk');
}
