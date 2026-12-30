// The only process that touches Android. Started by worker-link.ts, and does one thing at a time.
// `work` of the G1 tools is shared by a whole process, which is one reason why each device has a process of its own.
import { rm } from 'node:fs/promises';
import type { Writable } from 'node:stream';
import type { AndroidSite } from '@probe/contract';
import { setTimeout as sleep } from 'node:timers/promises';
import { findStranger } from '../../../../../eval/android/ownership/preflight.ts';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createRunFolder } from '../../../../../eval/android/ownership/run-folder.ts';
import { startWatchdog, waitForCleanup } from '../../../../../eval/android/ownership/watchdog.ts';
import { work } from '../../../../../eval/android/ownership/work.ts';
import { SetupError } from '../../../../../eval/android/setup-error.ts';
import type { AppNetwork } from '../app-network.ts';
import type { AndroidScreen, SavedUser } from '../device.ts';
import { hideAccount } from './account-text.ts';
import { AppOnDevice } from './app-on-device.ts';
import { DeviceError } from './device-error.ts';
import type { FromWorker, SentScreen, ToWorker, WorkerCalls, WorkerRequest } from './messages.ts';
import { prepareDevice } from './prepare-device.ts';
import { SignInWindow } from './sign-in-window.ts';
import { hideIdentifiers } from './tls-name.ts';

const LOOK_AROUND_MS = 3000;
const SETTLE_MS = 5000;

const isDebugging = process.env.PROBE_ANDROID_DEBUG === '1';
let step = 'starting';
let app: AppOnDevice | null = null;
let signInWindow: SignInWindow | null = null;
let watchdog: { pipe: Writable; reportFile: string } | null = null;
let queue: Promise<void> = Promise.resolve();
let isStopping = false;
let accountText: string | undefined;
let isSigningIn = false;

process.on('message', (message: ToWorker) => {
  if (message === 'stop') void stop();
  else queue = queue.then(() => answer(message));
});
// The engine is gone. Without it nobody would ask for a stop.
process.on('disconnect', () => void stop());
// Ctrl-C reaches the whole group of the terminal. The engine decides, and its end is noticed above.
process.on('SIGINT', () => {});

async function answer(request: WorkerRequest) {
  try {
    work.signal.throwIfAborted();
    send({ id: request.id, value: await perform(request) });
  } catch (error) {
    if (isDebugging) console.error(`[android] failed while ${step}:`, error);
    send({ id: request.id, error: explain(error) });
  }
}

async function perform(request: WorkerRequest) {
  if (request.method === 'open') return open(request.input);
  if (request.method === 'openSignIn') return openSignIn(request.input);
  if (request.method === 'saveSignIn') return saveSignIn(request.input);
  if (!app) throw new DeviceError('The Android device is not open');
  enterStep(`doing "${request.method}"`);
  if (request.method === 'act') await app.act(request.input);
  else if (request.method === 'stopApp') await app.stop();
  else if (request.method === 'pressBack') await app.pressBack();
  else if (request.method === 'confirmUser') await app.confirmUser();
  else return toSentScreen(await (request.method === 'reset' ? app.reset() : app.read(request.input)));
  return null;
}

function toSentScreen({ nodes, jpeg }: AndroidScreen): SentScreen {
  return { nodes, ...(jpeg ? { jpegBase64: jpeg.toString('base64') } : {}) };
}

async function open(input: { apk: string; network: AppNetwork; user?: SavedUser }) {
  accountText = input.user?.signs.accountText;
  const prepared = await prepare(input);
  app = new AppOnDevice(prepared, input.user?.signs);
  return prepared.build;
}

/** `app` stays empty: while a person signs in, no request may read the device. */
async function openSignIn(input: { apk: string; network: AppNetwork }) {
  isSigningIn = true;
  const prepared = await prepare({ ...input, isVisible: true });
  signInWindow = new SignInWindow(prepared, { enterStep, giveUp });
  await signInWindow.open();
  return prepared.build;
}

async function saveSignIn({ target, accountText }: WorkerCalls['saveSignIn']['input']) {
  if (!signInWindow) throw new DeviceError('The sign-in window is not open');
  return signInWindow.save(target, accountText);
}

async function prepare(input: { apk: string; network: AppNetwork; user?: SavedUser; isVisible?: boolean }) {
  if (watchdog) throw new DeviceError('The Android device was opened before');
  // The OS releases the lease on worker exit, including crashes. Never connect to the previous owner.
  const lease = createServer((socket) => socket.destroy());
  lease.listen({ host: '127.0.0.1', port: 16119, exclusive: true });
  await once(lease, 'listening').catch(() => {
    throw new DeviceError('Android is busy. Close any other Probe Android run first.');
  });
  const runFolder = await createRunFolder();
  if (work.signal.aborted) {
    await rm(runFolder, { recursive: true, force: true }).catch(() => {});
    work.signal.throwIfAborted();
  }
  const reportFile = `${runFolder}.cleanup.json`;
  watchdog = { ...startWatchdog(runFolder, reportFile), reportFile };
  send({ reportFile });
  const { ANDROID_HOME: sdk = '', JAVA_HOME: javaHome = '' } = process.env;
  const watchForStrangers = () => void giveUpBesideStrangers(runFolder);
  return prepareDevice({ ...input, runFolder, sdk, javaHome }, { enterStep, giveUp, watchForStrangers, onSite });
}

/** Someone may start Android Studio or an emulator meanwhile. A look that fails counts as one. */
async function giveUpBesideStrangers(runFolder: string) {
  while (!work.signal.aborted) {
    if (await findStranger(runFolder).catch(() => true)) {
      giveUp(new DeviceError('Android Studio or another Android tool was started, so Probe closed its emulator'));
    }
    await sleep(LOOK_AROUND_MS);
  }
}

/** Ends whatever is running and refuses everything after it. The first reason counts. */
function giveUp(reason: DeviceError, shouldStop = true) {
  if (!work.signal.aborted && !isStopping) send({ lost: reason.message });
  work.abort(reason);
  if (shouldStop) void stop();
}

/** Nothing new may start once the watchdog looks for what is left. */
async function stop() {
  if (isStopping) return;
  isStopping = true;
  giveUp(new DeviceError('The Android device was closed'), false);
  await Promise.race([queue, sleep(SETTLE_MS)]);
  watchdog?.pipe.end();
  // Otherwise the engine waits for the report and removes it.
  if (watchdog && !process.connected) await waitForCleanup(watchdog.reportFile);
  process.exit();
}

/** Tool output can hold paths and app text, so anything unexpected is reduced to the step it happened in. */
function explain(error: unknown) {
  const cause = work.signal.aborted ? work.signal.reason : error;
  if (cause instanceof DeviceError || cause instanceof SetupError) return cause.message;
  return `Android failed while ${step}`;
}

/** A name can hold the account, such as `ana.example.test`, or a token. Of a person who signs in nothing is told. */
function onSite(site: AndroidSite) {
  if (isSigningIn) return;
  const host = hideIdentifiers(accountText ? hideAccount(site.host, accountText) : site.host);
  send({ site: { ...site, host } });
}

function enterStep(name: string) {
  step = name;
  if (isDebugging) console.error(`[android] ${new Date().toISOString()} ${name}`);
}

function send(message: FromWorker) {
  if (process.connected) process.send?.(message, () => {});
}
