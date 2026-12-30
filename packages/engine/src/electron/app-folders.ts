import { execFile } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

/** Short on purpose: the path of a socket in it must stay under 104 characters. */
const PARENT = '/tmp';
const PREFIX = 'probe-app-';
const OWNER = new RegExp(`^${PREFIX}(\\d+)-`);
/** The names under which macOS keeps things for an app outside of its profile, whatever its home folder is. */
const LIBRARY_FOLDERS = ['Preferences', 'Caches', 'HTTPStorages', 'Saved Application State', 'WebKit'];
const REGISTER =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

const run = promisify(execFile);

/** A folder of this engine that a later engine can tell from those still in use. */
export function createAppFolder(...subfolders: string[]) {
  const folder = mkdtempSync(join(PARENT, `${PREFIX}${process.pid}-`));
  for (const name of subfolders) mkdirSync(join(folder, name));
  return folder;
}

/** Ends every process that runs from the folder or works in it, however it was started, and deletes the folder. */
export async function removeAppFolder(folder: string) {
  await killProcessesOf(folder);
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch (error) {
    console.error('The temporary folder of a tested app could not be removed yet.', error);
  }
}

async function killProcessesOf(folder: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const processIds = await listProcessesOf(folder);
    if (!processIds.length) return;
    for (const processId of processIds) kill(processId);
    await sleep(50);
  }
}

/** By command line: a program that the app started detached is no longer in its process group. */
async function listProcessesOf(folder: string) {
  const args = process.getuid ? ['-u', String(process.getuid()), '-axo', 'pid=,command='] : ['-axo', 'pid=,command='];
  const list = run('/bin/ps', args, { maxBuffer: 1e8 });
  // Without the list the folder can still go.
  const { stdout } = await list.catch(() => ({ stdout: '' }));
  const processIds: number[] = [];
  for (const line of stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const processId = Number(match[1]);
    const command = match[2] ?? '';
    if (Number.isSafeInteger(processId) && processId > 1 && processId !== process.pid && command.includes(folder + '/'))
      processIds.push(processId);
  }
  return processIds;
}

function kill(processId: number) {
  if (!Number.isSafeInteger(processId) || processId <= 1 || processId === process.pid) return;
  try {
    process.kill(processId, 'SIGKILL');
  } catch {
    // It has just ended.
  }
}

/** After a crash of the engine. */
export async function removeAbandonedAppFolders() {
  if (process.platform !== 'darwin') return;
  const uid = process.getuid?.();
  for (const name of readdirSync(PARENT)) {
    const owner = OWNER.exec(name)?.[1];
    if (!owner || isRunning(Number(owner))) continue;
    const folder = join(PARENT, name);
    try {
      const info = lstatSync(folder);
      if (info.isSymbolicLink() || !info.isDirectory() || (uid !== undefined && info.uid !== uid)) continue;
      await forgetApp(folder);
      await removeAppFolder(folder);
    } catch {
      // Skip entries that vanished or cannot be inspected safely.
    }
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

/** macOS identifies the copy of an app by this, so nothing is mixed up with the original. */
export function bundleIdOf(folder: string) {
  return 'dev.probe.tested.' + folder.slice(folder.lastIndexOf('/') + PREFIX.length + 1);
}

/** Removes what macOS itself noted about the copy of an app in this folder. */
export async function forgetApp(folder: string) {
  const bundleId = bundleIdOf(folder);
  for (const name of readdirSync(folder).filter((entry) => entry.endsWith('.app')))
    await run(REGISTER, ['-u', join(folder, name)]).catch(() => {});
  // The preferences service would write its copy in memory back.
  await run('/usr/bin/defaults', ['delete', bundleId]).catch(() => {});
  for (const name of LIBRARY_FOLDERS)
    for (const suffix of ['', '.plist', '.savedState'])
      rmSync(join(homedir(), 'Library', name, bundleId + suffix), { recursive: true, force: true });
}
