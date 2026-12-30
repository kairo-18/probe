// What the engine and the device worker say to each other. Plain JSON, because their Node versions may differ.
import type { AndroidAction, AndroidBuild } from '@probe/contract';
import type { AndroidNode } from '../device.ts';

export interface SentScreen {
  nodes: AndroidNode[];
  jpegBase64?: string;
}

export interface WorkerCalls {
  open: { input: { apk: string; localPorts: number[] }; result: AndroidBuild };
  reset: { input: null; result: SentScreen };
  read: { input: { withPicture: boolean }; result: SentScreen };
  act: { input: AndroidAction; result: null };
}

export type WorkerRequest = {
  [Method in keyof WorkerCalls]: { id: number; method: Method; input: WorkerCalls[Method]['input'] };
}[keyof WorkerCalls];

/** `stop` overtakes everything that is still going on. */
export type ToWorker = WorkerRequest | 'stop';

export type FromWorker =
  /** Sent before any tool starts. The watchdog writes this file once everything is stopped and removed. */
  { reportFile: string } | { fatal: string } | { id: number; value: unknown } | { id: number; error: string };
