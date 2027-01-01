import { type ChildProcess, execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const GRACE_PERIOD_MS = 450;
const TASKKILL_TIMEOUT_MS = 5000;

/** Stops a child and everything it started: politely first, then by force. */
export async function terminateProcessGroup(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === 'win32') return terminateWindowsTree(child, child.pid);
  signalProcessGroup(child.pid, 'SIGTERM');
  const isRunning = child.exitCode === null && !child.signalCode;
  if (isRunning) {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    await Promise.race([exited, sleep(GRACE_PERIOD_MS, undefined, { ref: false })]);
  }
  signalProcessGroup(child.pid, 'SIGKILL');
}

async function terminateWindowsTree(child: ChildProcess, pid: number) {
  try {
    await promisify(execFile)('taskkill', ['/pid', String(pid), '/T', '/F'], {
      timeout: TASKKILL_TIMEOUT_MS,
      windowsHide: true,
    });
  } catch {
    try {
      child.kill();
    } catch {
      // The process tree is already gone.
    }
  }
}

function signalProcessGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {
    // The group is already gone.
  }
}
