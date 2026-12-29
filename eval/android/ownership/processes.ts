// Which processes are ours. A process is ours when its program file lies in the run folder, which only this run has.
// Nothing here ever matches by name, port or parent, and nothing else is ever stopped.
import { execFile } from 'node:child_process';
import { userInfo } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';

const run = promisify(execFile);
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const GRACE_MS = 3000;
const QUIET_MS = 500;
const GIVE_UP_MS = 20_000;
/** The recorder keeps the real ADB under the second name. */
const ANDROID_PROGRAM = /^(adb|adb-program|emulator|netsimd|qemu-system-[\w-]+)$/;
/** Other apps bundle a crash handler of the same name, but not in a folder of that name. */
const CRASH_HANDLER = /^(.*\/)?emulator\/crashpad_handler$|^crashpad_handler$/;

export interface RunningProcess {
  pid: number;
  startedAt: string;
  program: string;
  /** The kernel named the program's file. Otherwise `program` is only what ps shows, which anybody can choose. */
  isIdentified: boolean;
  isOwnAccount: boolean;
}

export async function listProcesses(): Promise<RunningProcess[]> {
  const before = await listStarted();
  const programs = parseProgramFiles(await runLsof(['-a', '-u', String(userInfo().uid), '-d', 'txt', '-Fpn']));
  // A number that was given to another process in between would get the wrong program.
  const after = new Map((await listStarted()).map(({ pid, startedAt }) => [pid, startedAt]));
  return before.map(({ uid, ...found }) => {
    const program = after.get(found.pid) === found.startedAt ? programs.get(found.pid) : undefined;
    const isOwnAccount = uid === userInfo().uid;
    return { ...found, program: program ?? found.program, isIdentified: program !== undefined, isOwnAccount };
  });
}

async function listStarted() {
  const options = { maxBuffer: MAX_OUTPUT_BYTES, env: { LC_ALL: 'C' } };
  return parseProcesses((await run('/bin/ps', ['-axww', '-o', 'pid=,uid=,lstart=,comm='], options)).stdout);
}

/** The first mapped file of a process is its program. */
export function parseProgramFiles(text: string) {
  const programs = new Map<number, string>();
  let pid = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && !programs.has(pid)) programs.set(pid, line.slice(1));
  }
  return programs;
}

export function parseProcesses(text: string) {
  const lines = text.matchAll(/^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(\S.*)$/gm);
  return [...lines].map(([, pid, uid, startedAt = '', program = '']) => {
    return { pid: Number(pid), uid: Number(uid), startedAt, program };
  });
}

export function isInside(program: string, folder: string) {
  return program.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
}

export async function listOwned(folder: string) {
  return findOwned(await listProcesses(), folder);
}

/**
 * Also what may be ours but could not be identified. It is never stopped, and nothing counts as clean beside it.
 * A full path elsewhere is no such case: Probe starts every program by its path in the folder.
 */
export function findOwned(processes: RunningProcess[], folder: string) {
  return processes.filter(({ program, isIdentified, isOwnAccount }) => {
    if (!isOwnAccount) return false;
    return isInside(program, folder) || (!isIdentified && !path.isAbsolute(program) && isAndroidTool(program));
  });
}

function isAndroidTool(program: string) {
  return ANDROID_PROGRAM.test(path.basename(program)) || CRASH_HANDLER.test(program);
}

/** Android tools and Android Studio that do not belong to this run. Their presence is a reason not to start. */
export function findForeignTools(processes: RunningProcess[], folder: string) {
  return processes.filter(({ program }) => {
    if (isInside(program, folder)) return false;
    return isAndroidTool(program) || /\/Android Studio[^/]*\.app\/.*\/studio$/.test(program);
  });
}

/**
 * Asks first, then insists, until the folder has been quiet for a moment: a program may just be starting another one.
 * Returns what is left, which has to be nothing.
 */
export async function stopOwned(folder: string) {
  const startedAt = Date.now();
  let quietSince: number | null = null;
  while (Date.now() - startedAt < GIVE_UP_MS) {
    const owned = await listOwned(folder);
    if (owned.length > 0) {
      quietSince = null;
      await signal(owned, folder, Date.now() - startedAt < GRACE_MS ? 'SIGTERM' : 'SIGKILL');
    }
    quietSince ??= owned.length === 0 ? Date.now() : null;
    if (quietSince !== null && Date.now() - quietSince >= QUIET_MS) return [];
    await sleep(100);
  }
  return listOwned(folder);
}

async function signal(owned: RunningProcess[], folder: string, name: NodeJS.Signals) {
  for (const candidate of owned.filter(({ isIdentified }) => isIdentified)) {
    if (!(await isStillOwned(candidate, folder))) continue;
    try {
      process.kill(candidate.pid, name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
}

/** Looks again right before the signal: a number that was reused in between belongs to someone else. */
async function isStillOwned(before: RunningProcess, folder: string) {
  return (await listOwned(folder)).some((now) => isDeepStrictEqual(now, before));
}

/** Ports are shared by all accounts of the Mac. lsof shows those of this account, netstat all, without owners. */
export async function listListeningPorts() {
  const [own, all] = await Promise.all([
    runLsof(['-nP', '-iTCP', '-sTCP:LISTEN', '-Fn']),
    run('/usr/sbin/netstat', ['-an', '-p', 'tcp'], { maxBuffer: MAX_OUTPUT_BYTES }),
  ]);
  return new Set([...parseListeningPorts(own), ...parseNetstatPorts(all.stdout)]);
}

export function parseNetstatPorts(text: string) {
  return [...text.matchAll(/^tcp\S*\s+\d+\s+\d+\s+\S+\.(\d+)\s+\S+\s+LISTEN\b/gm)].map((match) => Number(match[1]));
}

/** Process IDs by port, for the processes of this account. */
export async function listListeners() {
  return parseListeners(await runLsof(['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']));
}

export function parseListeners(text: string) {
  const listeners = new Map<number, Set<number>>();
  let pid = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    const port = /^n.*:(\d+)$/.exec(line)?.[1];
    if (port) listeners.set(Number(port), (listeners.get(Number(port)) ?? new Set()).add(pid));
  }
  return listeners;
}

/** lsof ends with 1 when it finds nothing, or when a process went away while it looked. */
async function runLsof(args: string[]) {
  return run('/usr/sbin/lsof', args, { maxBuffer: MAX_OUTPUT_BYTES }).then(
    ({ stdout }) => stdout,
    (error: { code?: unknown; stdout?: string }) => {
      if (error.code === 1) return error.stdout ?? '';
      throw error;
    },
  );
}

export function parseListeningPorts(text: string) {
  return new Set([...text.matchAll(/^n.*:(\d+)$/gm)].map((match) => Number(match[1])));
}
