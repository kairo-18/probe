import type { ChildProcess } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const GRACE_PERIOD_MS = 450;

/** Stops a detached child and everything it started: politely first, then by force. */
export async function terminateProcessGroup(child: ChildProcess) {
  if (!child.pid) return;
  signalProcessGroup(child.pid, 'SIGTERM');
  const isRunning = child.exitCode === null && !child.signalCode;
  if (isRunning) {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    await Promise.race([exited, sleep(GRACE_PERIOD_MS, undefined, { ref: false })]);
  }
  signalProcessGroup(child.pid, 'SIGKILL');
}

function signalProcessGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}
