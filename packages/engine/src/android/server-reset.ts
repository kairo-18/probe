import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { homedir } from 'node:os';
import { OutputTail } from '../projects/output-tail.ts';
import { terminateProcessGroup } from '../shared/terminate-process.ts';
import type { AndroidDevice } from './device.ts';

const LIMIT_MS = 60_000;

/**
 * An app can be put back to its first start, but its server keeps what every run and replay did there. So the user can
 * name a command that puts the server back too. It runs on this Mac before every start of the app.
 */
export function withServerReset(
  device: AndroidDevice,
  command: string | undefined,
  signal: AbortSignal,
): AndroidDevice {
  if (!command) return device;
  return {
    ...device,
    reset: async () => {
      await runReset(command, signal);
      return device.reset();
    },
  };
}

async function runReset(command: string, signal: AbortSignal) {
  const reset = spawn('/bin/sh', ['-c', command], {
    cwd: homedir(),
    detached: true, // so that whatever it starts can be ended with it
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = new OutputTail(reset.stdout, reset.stderr);
  try {
    await once(reset, 'exit', { signal: AbortSignal.any([signal, AbortSignal.timeout(LIMIT_MS)]) });
  } catch (error) {
    await terminateProcessGroup(reset);
    signal.throwIfAborted();
    throw Error('The command that resets the server did not end within 60 s.', { cause: error });
  }
  if (reset.exitCode !== 0) throw Error('The command that resets the server failed.' + output.describe());
}
