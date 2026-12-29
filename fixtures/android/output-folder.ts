// Where the test key and the APKs go. Never inside the repository, also not through a link or an odd name.
import { lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

/** Checks everything before the first write, and returns the real path. */
export async function createOutputFolder(folder: string, repository: string) {
  const target = await resolveLinks(path.resolve(folder));
  if (await isInside(target, repository)) throw Error('Choose a folder outside the repository');
  await mkdir(target, { recursive: true });
  if ((await readdir(target)).length > 0) throw Error('Choose an empty folder');
  return target;
}

/** Compares the folders on disk, not their names: macOS shows one folder under several real paths. */
async function isInside(target: string, repository: string): Promise<boolean> {
  if (await isSameFolder(target, repository)) return true;
  const parent = path.dirname(target);
  return parent !== target && (await isInside(parent, repository));
}

async function isSameFolder(target: string, repository: string) {
  const repositoryOnDisk = await stat(repository, { bigint: true });
  const targetOnDisk = await stat(target, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  return targetOnDisk?.dev === repositoryOnDisk.dev && targetOnDisk.ino === repositoryOnDisk.ino;
}

/** The folder may not exist yet, so links are resolved in the part that does. */
async function resolveLinks(target: string): Promise<string> {
  try {
    return await realpath(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const isBrokenLink = await lstat(target).then(
    () => true,
    () => false,
  );
  if (isBrokenLink) throw Error('Choose a folder, not a broken link');
  return path.join(await resolveLinks(path.dirname(target)), path.basename(target));
}
