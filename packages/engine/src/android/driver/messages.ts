// What the engine and the device worker say to each other. Plain JSON, because their Node versions may differ.
import type { AndroidAction, AndroidBuild, AndroidSite } from '@probe/contract';
import type { AppNetwork } from '../app-network.ts';
import type { AndroidNode, SavedUser, SealedDevice, SignInSigns } from '../device.ts';

export interface SentScreen {
  nodes: AndroidNode[];
  jpegBase64?: string;
}

export interface WorkerCalls {
  open: { input: { apk: string; network: AppNetwork; user?: SavedUser }; result: AndroidBuild };
  /** Instead of `open`: a visible device, which then only takes `saveSignIn`. */
  openSignIn: { input: { apk: string; network: AppNetwork }; result: AndroidBuild };
  saveSignIn: { input: { target: SealedDevice; accountText?: string }; result: SignInSigns };
  reset: { input: null; result: SentScreen };
  read: { input: { withPicture: boolean }; result: SentScreen };
  act: { input: AndroidAction; result: null };
  stopApp: { input: null; result: null };
  pressBack: { input: null; result: null };
  confirmUser: { input: null; result: null };
}

export type WorkerRequest = {
  [Method in keyof WorkerCalls]: { id: number; method: Method; input: WorkerCalls[Method]['input'] };
}[keyof WorkerCalls];

/** `stop` overtakes everything that is still going on. */
export type ToWorker = WorkerRequest | 'stop';

export type FromWorker =
  /** Sent before any tool starts. The watchdog writes this file once everything is stopped and removed. */
  | { reportFile: string }
  | /** The device is gone. */ { lost: string }
  | { site: AndroidSite }
  | { id: number; value: unknown }
  | { id: number; error: string };
