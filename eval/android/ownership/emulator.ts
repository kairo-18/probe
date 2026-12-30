// A new device per side, made from the pinned image. No Google account, snapshot, sound, camera or window.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { MARK_OF_EMULATOR } from './adb-recorder.ts';
import { hasEnded, runOnDevice } from './adb-server.ts';
import { confineToThisMac } from './confinement.ts';
import { type Side, avdFolderOf, environmentOf, sdkOf } from './side.ts';
import { waitUntil } from './wait-until.ts';
import { work } from './work.ts';

export const IMAGE = 'system-images/android-34/google_apis_playstore/arm64-v8a';
const BOOT_TIMEOUT_MS = 120_000;
const DEVICE = {
  'PlayStore.enabled': 'true',
  'abi.type': 'arm64-v8a',
  'disk.dataPartition.size': '2G',
  'fastboot.forceColdBoot': 'yes',
  'fastboot.forceFastBoot': 'no',
  'hw.audioInput': 'no',
  'hw.camera.back': 'none',
  'hw.camera.front': 'none',
  'hw.cpu.arch': 'arm64',
  'hw.cpu.ncore': '3',
  'hw.keyboard': 'yes',
  'hw.lcd.density': '420',
  'hw.lcd.height': '2400',
  'hw.lcd.width': '1080',
  'hw.ramSize': '2048',
  'hw.sdCard': 'no',
  'image.sysdir.1': IMAGE + '/',
  'tag.id': 'google_apis_playstore',
  target: 'android-34',
};

export async function createDevice(side: Side) {
  const device = path.join(avdFolderOf(side), 'g1.avd');
  await mkdir(device, { recursive: true });
  await writeFile(path.join(avdFolderOf(side), 'g1.ini'), toIni({ path: device, target: 'android-34' }));
  await writeFile(path.join(device, 'config.ini'), toIni({ AvdId: 'g1', ...DEVICE }));
}

function toIni(values: Record<string, string>) {
  return Object.entries(values)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');
}

interface EmulatorOptions {
  /** With an SDK for it, it opens a window for a person who signs in. */
  windowSdk?: string;
  /** Of a proxy on this Mac, for every TCP connection of the device. */
  proxyPort?: number;
}

/** `wall` is the sandbox profile it runs under. */
export function startEmulator(
  side: Side,
  wall = confineToThisMac(side),
  { windowSdk, proxyPort }: EmulatorOptions = {},
): ChildProcess {
  const ports = ['-port', String(side.consolePort), '-grpc', String(side.grpcPort), '-grpc-use-token'];
  const quiet = [...(windowSdk ? [] : ['-no-window']), '-no-audio', '-no-boot-anim', '-no-snapshot', '-no-metrics'];
  // Without Bluetooth and simulated Wi-Fi there is no netsimd, a helper that takes port 6402 for the whole Mac.
  const features = ['-gpu', 'swiftshader_indirect', '-feature', '-BluetoothEmulation,-WiFiPacketStream'];
  const proxy = proxyPort ? ['-http-proxy', `http://127.0.0.1:${proxyPort}`] : [];
  work.signal.throwIfAborted();
  const program = path.join(sdkOf(side), 'emulator', 'emulator');
  return spawn(
    '/usr/bin/sandbox-exec',
    ['-p', wall, program, '-avd', 'g1', ...ports, ...quiet, ...features, ...proxy],
    {
      env: {
        ...environmentOf(side),
        ...MARK_OF_EMULATOR,
        ...(windowSdk ? { ANDROID_HOME: windowSdk, ANDROID_SDK_ROOT: windowSdk } : {}),
      },
      cwd: side.folder,
      stdio: 'ignore',
    },
  );
}

export async function waitForBoot(side: Side, emulator: ChildProcess) {
  await waitUntil(`the ${side.name} device`, BOOT_TIMEOUT_MS, async () => {
    if (hasEnded(emulator)) throw Error(`the ${side.name} emulator ended during its start`);
    const answer = await runOnDevice(side, ['shell', 'getprop', 'sys.boot_completed']).catch(() => '');
    return answer === '1';
  });
  await quietDevice(side);
}

/** Android's Bluetooth service keeps crashing without its emulation, and each crash puts a dialog over the app. */
async function quietDevice(side: Side) {
  await runOnDevice(side, ['shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1']);
  await runOnDevice(side, ['shell', 'cmd', 'bluetooth_manager', 'disable']);
  await runOnDevice(side, ['shell', 'am', 'force-stop', 'com.google.android.bluetooth']);
}
