// Proof that the developer's own Android files stayed as they were. Reads names, sizes and times, never contents.
import { createHash } from 'node:crypto';
import { lstat, readdir } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import path from 'node:path';

export function developerFolders(sdk: string) {
  const home = homedir();
  return {
    'android-home': path.join(home, '.android'),
    sdk,
    'emulator-discovery': path.join(home, 'Library/Caches/TemporaryItems/avd/running'),
    'emulator-temporary': path.join('/private/tmp', `android-${userInfo().username}`),
  };
}

export async function fingerprintFolders(folders: Record<string, string>) {
  const entries = Object.entries(folders).map(async ([name, folder]) => [name, await fingerprint(folder)] as const);
  return Object.fromEntries(await Promise.all(entries));
}

async function fingerprint(folder: string) {
  const names = await readdir(folder, { recursive: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (names === null) return 'missing';
  const hash = createHash('sha256');
  for (const name of ['.', ...names.sort()]) {
    const { size, mtimeMs, ctimeMs, ino, mode } = await lstat(path.join(folder, name));
    hash.update(JSON.stringify([name, size, mtimeMs, ctimeMs, ino, mode]));
  }
  return hash.digest('hex');
}
