import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { homedir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { OutputTail } from '../projects/output-tail.ts';
import { terminateProcessGroup } from '../shared/terminate-process.ts';
import type { AndroidDevice } from './device.ts';
import { cleanText } from './inputs.ts';

const LIMIT_MS = 60_000;
/** For the last words of a command that has ended. Something it left running can keep its output open. */
const LAST_OUTPUT_MS = 500;

/**
 * An app can be put back to its first start, but its server keeps what every run and replay did there. So the user can
 * name a command that puts the server back too. It runs on this Mac before every start of the app, while the app is
 * stopped, because one that runs could write to the server right after.
 */
export function withServerReset(
  device: AndroidDevice,
  command: string | undefined,
  signal: AbortSignal,
): AndroidDevice {
  if (!command) return device;
  let running: Promise<unknown> = Promise.resolve();
  return {
    ...device,
    reset: async () => {
      await device.stopApp?.();
      const reset = runReset(command, signal);
      running = reset.catch(() => {});
      await reset;
      return device.reset();
    },
    close: async () => {
      await running;
      await device.close();
    },
  };
}

async function runReset(command: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const reset = spawn('/bin/sh', ['-c', command], {
    cwd: homedir(),
    detached: true, // so that whatever it starts can be ended with it
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = new OutputTail(reset.stdout, reset.stderr);
  const closed = once(reset, 'close').catch(() => {});
  try {
    await once(reset, 'exit', { signal: AbortSignal.any([signal, AbortSignal.timeout(LIMIT_MS)]) });
  } catch (error) {
    await terminateProcessGroup(reset);
    signal.throwIfAborted();
    throw Error('The command that resets the server did not end within 60 s.', { cause: error });
  }
  if (reset.exitCode === 0) return;
  await Promise.race([closed, sleep(LAST_OUTPUT_MS)]);
  // On one line, because that is all that a status shows.
  const lastLine = cleanText(output.describe()).trim().split('\n').at(-1);
  throw Error(`The command that resets the server failed${lastLine ? ': ' + lastLine : '.'}`);
}
