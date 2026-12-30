// Opens one emulator for one development build. Experimental, and only from a source checkout:
//   PROBE_ANDROID=1            required
//   ANDROID_HOME, JAVA_HOME    default to ~/Library/Android/sdk and Android Studio's own Java
//   PROBE_ANDROID_NODE         Node 24 for the worker, needed only when the engine runs inside Electron without pnpm
//   PROBE_ANDROID_DEBUG=1      the worker prints its steps and raw errors, which can hold local paths, to stderr
// Everything that touches Android runs in a worker, so that a crash or an abort ends in the same cleanup.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { OFFLINE } from '../app-network.ts';
import type { AndroidDevice, AndroidScreen, OpenAndroidDevice, OpenSignInDevice, SavedUser } from '../device.ts';
import { DeviceError } from './device-error.ts';
import type { SentScreen } from './messages.ts';
import { WorkerLink, type WorkerProgram } from './worker-link.ts';

const OPEN_TIMEOUT_MS = 300_000;
const RESET_TIMEOUT_MS = 240_000;
/** Three starts, and one more when the window opens again. */
const SAVE_TIMEOUT_MS = 900_000;
const STEP_TIMEOUT_MS = 120_000;
const STUDIO_JAVA = '/Applications/Android Studio.app/Contents/jbr/Contents/Home';

export const openAndroidDevice: OpenAndroidDevice = async (apk, signal, network, user) => {
  requireSupportedHost();
  return openWith(describeWorker(), path.resolve(apk), signal, network, user);
};

export const openSignInDevice: OpenSignInDevice = async (apk, signal, network = OFFLINE) => {
  requireSupportedHost();
  const { link, close } = reserveLink(describeWorker(), signal);
  const input = { apk: path.resolve(apk), network };
  const build = await openOrClose(() => link.call('openSignIn', input, OPEN_TIMEOUT_MS), close);
  return {
    build,
    closed: link.ended,
    save: (target, accountText) => link.call('saveSignIn', { target, accountText }, SAVE_TIMEOUT_MS),
    close,
  };
};

/** Apart from openAndroidDevice so that tests can pass a worker that touches no device. */
export async function openWith(
  program: WorkerProgram,
  apk: string,
  signal: AbortSignal,
  network = OFFLINE,
  user?: SavedUser,
): Promise<AndroidDevice> {
  const { link, close } = reserveLink(program, signal);
  const build = await openOrClose(() => link.call('open', { apk, network, user }, OPEN_TIMEOUT_MS), close);
  return toDevice(link, build, close, { hasUser: !!user, hasInternet: network.hasInternet });
}

let isInUse = false;

function reserveLink(program: WorkerProgram, signal: AbortSignal) {
  signal.throwIfAborted();
  if (isInUse) throw new DeviceError('Another Android session is still open. Probe runs one at a time');
  const link = new WorkerLink(program);
  isInUse = true;
  const stopOnAbort = () => link.close(signal.reason as Error).catch(() => {}); // close() reports it to the caller
  signal.addEventListener('abort', stopOnAbort, { once: true });
  const close = once(async () => {
    try {
      await link.close();
    } finally {
      signal.removeEventListener('abort', stopOnAbort);
      isInUse = false;
    }
  });
  return { link, close };
}

async function openOrClose<Opened>(open: () => Promise<Opened>, close: () => Promise<void>) {
  try {
    return await open();
  } catch (error) {
    await close().catch((cleanupError: Error) => {
      throw new DeviceError(`${(error as Error).message}. ${cleanupError.message}`, { cause: error });
    });
    throw error;
  }
}

function toDevice(
  link: WorkerLink,
  build: AndroidDevice['build'],
  close: () => Promise<void>,
  { hasUser, hasInternet }: { hasUser: boolean; hasInternet: boolean },
): AndroidDevice {
  const confirmUser = async () => {
    await link.call('confirmUser', null, RESET_TIMEOUT_MS);
  };
  return {
    build,
    reset: async () => toScreen(await link.call('reset', null, RESET_TIMEOUT_MS)),
    read: async (options = { withPicture: true }) => toScreen(await link.call('read', options, STEP_TIMEOUT_MS)),
    act: async (action) => {
      await link.call('act', action, STEP_TIMEOUT_MS);
    },
    stopApp: async () => {
      await link.call('stopApp', null, STEP_TIMEOUT_MS);
    },
    pressBack: async () => {
      await link.call('pressBack', null, STEP_TIMEOUT_MS);
    },
    ...(hasUser ? { confirmUser } : {}),
    ...(hasInternet ? { sites: () => [...link.sites] } : {}),
    close,
  };
}

function toScreen({ nodes, jpegBase64 }: SentScreen): AndroidScreen {
  return jpegBase64 === undefined ? { nodes } : { nodes, jpeg: Buffer.from(jpegBase64, 'base64') };
}

/** A late second call must not mark a newer device as closed. */
function once(close: () => Promise<void>) {
  let closing: Promise<void> | undefined;
  return () => (closing ??= close());
}

function requireSupportedHost() {
  if (process.env.PROBE_ANDROID !== '1') throw new DeviceError('Android is experimental. Set PROBE_ANDROID=1');
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new DeviceError('Android needs a Mac with Apple silicon');
  }
}

function describeWorker(): WorkerProgram {
  const { ANDROID_HOME, JAVA_HOME, PROBE_ANDROID_DEBUG } = process.env;
  return {
    script: findWorkerScript(),
    node: findNode(),
    isDebugging: PROBE_ANDROID_DEBUG === '1',
    env: {
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LANG: 'en_US.UTF-8',
      ANDROID_HOME: ANDROID_HOME || path.join(homedir(), 'Library/Android/sdk'),
      JAVA_HOME: JAVA_HOME || STUDIO_JAVA,
      ...(PROBE_ANDROID_DEBUG === '1' ? { PROBE_ANDROID_DEBUG } : {}),
    },
  };
}

/** `pnpm dev` runs the engine as a bundle in apps/desktop/out. The worker is never bundled. */
function findWorkerScript() {
  const candidates = ['device-worker.ts', '../../../packages/engine/src/android/driver/device-worker.ts'];
  const script = candidates.map((file) => path.join(import.meta.dirname, file)).find((file) => existsSync(file));
  if (!script) throw new DeviceError('Android works only from a source checkout of Probe');
  return script;
}

/** Electron's program is not Node. pnpm names the Node that it runs with. */
function findNode() {
  const { PROBE_ANDROID_NODE, npm_node_execpath: nodeOfPnpm } = process.env;
  const node = PROBE_ANDROID_NODE || (process.versions.electron ? nodeOfPnpm : process.execPath);
  if (!node) throw new DeviceError('Set PROBE_ANDROID_NODE to the path of Node 24');
  return node;
}
