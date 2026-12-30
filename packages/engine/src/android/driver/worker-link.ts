// The engine's end of the device worker. However it ends, its watchdog cleans up, and close() waits for the report.
import { type ChildProcess, fork } from 'node:child_process';
import { lstat, readFile, rm } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidSite } from '@probe/contract';
import { DeviceError } from './device-error.ts';
import type { FromWorker, ToWorker, WorkerCalls } from './messages.ts';

const STOP_TIMEOUT_MS = 10_000;
const CLEANUP_TIMEOUT_MS = 30_000;

export interface WorkerProgram {
  node: string;
  script: string;
  env: NodeJS.ProcessEnv;
  isDebugging: boolean;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export class WorkerLink {
  private readonly worker: ChildProcess;
  private readonly hasEnded: Promise<void>;
  private readonly pending = new Map<number, PendingCall>();
  private reportFile: string | null = null;
  private failure: Error | null = null;
  private readonly over = Promise.withResolvers<void>();
  private closing: Promise<void> | null = null;
  private lastId = 0;
  readonly sites: AndroidSite[] = [];

  constructor({ node, script, env, isDebugging }: WorkerProgram) {
    this.worker = fork(script, [], {
      execPath: node,
      execArgv: [],
      env,
      stdio: ['ignore', 'ignore', isDebugging ? 'inherit' : 'ignore', 'ipc'],
    });
    this.worker.on('message', (message) => this.receive(message as FromWorker));
    this.hasEnded = new Promise((resolve) => {
      const end = () => {
        this.fail(new DeviceError('The Android worker ended unexpectedly'));
        resolve();
      };
      this.worker.once('exit', end).once('error', end);
    });
  }

  /** Resolves when no call can succeed any more. */
  get ended() {
    return this.over.promise;
  }

  call<Method extends keyof WorkerCalls>(
    method: Method,
    input: WorkerCalls[Method]['input'],
    timeoutMs: number,
  ): Promise<WorkerCalls[Method]['result']> {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.close(new DeviceError('The Android device did not answer in time')).catch(() => {});
      }, timeoutMs);
      const settle = () => {
        clearTimeout(timer);
        this.pending.delete(id);
      };
      this.pending.set(id, {
        resolve: (value) => (settle(), resolve(value as WorkerCalls[Method]['result'])),
        reject: (error) => (settle(), reject(error)),
      });
      this.send({ id, method, input } as ToWorker);
    });
  }

  /** Rejects when the cleanup could not be confirmed. */
  close(reason: Error = new DeviceError('The Android device was closed')): Promise<void> {
    this.fail(reason);
    this.closing ??= this.shutDown();
    return this.closing;
  }

  private async shutDown() {
    this.send('stop');
    const waiting = new AbortController();
    const killLater = sleep(STOP_TIMEOUT_MS, undefined, { signal: waiting.signal }).then(
      () => this.worker.kill('SIGKILL'),
      () => {},
    );
    await this.hasEnded;
    waiting.abort();
    await killLater;
    if (this.reportFile !== null && !(await isCleanedUp(this.reportFile))) {
      throw new DeviceError('Cleanup is not confirmed. Look for a probe-g1-run folder in /private/tmp');
    }
  }

  private send(message: ToWorker) {
    // An end of the worker is reported by its exit event.
    if (this.worker.connected) this.worker.send(message, () => {});
  }

  private receive(message: FromWorker) {
    if ('reportFile' in message) this.reportFile = message.reportFile;
    else if ('site' in message) this.sites.push(message.site);
    else if ('lost' in message) this.close(new DeviceError(message.lost)).catch(() => {});
    else if ('error' in message) this.pending.get(message.id)?.reject(new DeviceError(message.error));
    else this.pending.get(message.id)?.resolve(message.value);
  }

  /** The first reason counts. Calls that are waiting, and all later ones, get it. */
  private fail(error: Error) {
    this.failure ??= error;
    this.over.resolve();
    for (const { reject } of this.pending.values()) reject(this.failure);
  }
}

/** The report appears as a whole, once everything is stopped and removed. */
async function isCleanedUp(reportFile: string) {
  const deadline = Date.now() + CLEANUP_TIMEOUT_MS;
  const ownUid = userInfo().uid;
  while (Date.now() < deadline) {
    const info = await lstat(reportFile).catch(() => null);
    if (info) {
      if (info.isSymbolicLink() || !info.isFile() || info.uid !== ownUid) return false;
      const text = await readFile(reportFile, 'utf8').catch(() => null);
      await rm(reportFile, { force: true }).catch(() => {});
      if (text === null) return false;
      try {
        const report = JSON.parse(text) as { stopped?: unknown; removed?: unknown };
        return report.stopped === true && report.removed === true;
      } catch {
        return false;
      }
    }
    await sleep(100);
  }
  return false;
}
