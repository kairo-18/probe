// The temporary folder of one run. Programs that stop processes or delete files first prove that they are in one:
// anybody can start them with any path.
import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isInside } from './processes.ts';

const MARKER = '.probe-g1-run';
/** Below /private/tmp, because the path of a socket has a short limit. */
const ROOT = /^\/private\/tmp\/probe-g1-run\.\w{6}(?=\/|$)/;

export interface FolderIdentity {
  folder: string;
  root: string;
  device: number;
  inode: number;
  marker: string;
}

export async function createRunFolder() {
  const folder = await realpath(await mkdtemp('/private/tmp/probe-g1-run.'));
  await writeFile(path.join(folder, MARKER), randomUUID(), { flag: 'wx', mode: 0o600 });
  return folder;
}

/** Of a run folder, or of a folder of one side inside it. Throws for everything else. */
export async function identifyFolder(folder: string): Promise<FolderIdentity> {
  const root = ROOT.exec(folder)?.[0];
  if (!root || (await realpath(folder)) !== folder) throw Error('The folder is not part of a run');
  const [ownMarker, rootFolder, own] = [path.join(root, MARKER), await lstat(root), await lstat(folder)];
  const files = [await lstat(ownMarker), rootFolder, own];
  const marker = await readFile(ownMarker, 'utf8');
  const isPrivate = files.every(({ uid, mode }) => uid === userInfo().uid && (mode & 0o022) === 0);
  if (!files[0]?.isFile() || !own.isDirectory() || !isPrivate || !/^[\da-f-]{36}$/.test(marker)) {
    throw Error('The folder is not part of a run');
  }
  return { folder, root, device: own.dev, inode: own.ino, marker };
}

/** Under its real path, so that a link or `..` cannot lead out of the folder. */
export async function isRealPathInside(file: string, folder: string) {
  const found = await realpath(file).catch(() => null);
  return found === file && isInside(found, folder);
}

/** Whether the path still leads to the same folder of the same run. */
export async function isSameFolder(before: FolderIdentity) {
  return identifyFolder(before.folder).then(
    (now) => isDeepStrictEqual(before, now),
    () => false,
  );
}

/** Next to the folder and under a name that only runs use. */
export function isReportFile(reportFile: string, folder: string) {
  const names =
    ROOT.exec(folder)?.[0] === folder
      ? [`${path.basename(folder)}.cleanup.json`]
      : ['cleanup-boot.json', 'cleanup-replay.json'];
  return names.some((name) => reportFile === path.join(path.dirname(folder), name));
}
