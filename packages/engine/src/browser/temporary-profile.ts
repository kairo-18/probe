import { mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PREFIX = 'probe-sign-in-';
const OWNER = new RegExp(`^${PREFIX}(\\d+)-`);

/** The name carries this process's ID, so that a later Probe can tell whether the profile is still in use. */
export function createTemporaryProfile() {
  return mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`));
}

/** Never throws. What a browser still holds on to is removed by a later start. */
export function removeTemporaryProfile(profileDir: string) {
  try {
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 10 });
  } catch (error) {
    console.error('A temporary sign-in profile could not be removed yet.', error);
  }
}

/** After a crash, a profile with the user's sign-in in it may be left on disk. */
export function removeAbandonedProfiles() {
  for (const name of readdirSync(tmpdir())) {
    const owner = OWNER.exec(name)?.[1];
    if (!owner || isRunning(Number(owner))) continue;
    const profileDir = join(tmpdir(), name);
    const browserId = readBrowserProcessId(profileDir);
    if (!browserId || !isRunning(browserId)) removeTemporaryProfile(profileDir);
  }
}

/** Chrome on macOS and Linux marks a profile in use with a link to "<host>-<process ID>". */
function readBrowserProcessId(profileDir: string) {
  try {
    return Number(readlinkSync(join(profileDir, 'SingletonLock')).split('-').at(-1));
  } catch {
    return null;
  }
}

function isRunning(processId: number) {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
