// An emulator announces itself in a file below its HOME. Android Studio finds emulators there, without any ADB.
import { readdir } from 'node:fs/promises';
import path from 'node:path';

/** Process IDs, from the names of the files alone. What is in them gives access to the device and is never read. */
export async function listAnnounced(home: string) {
  const names = await readdir(path.join(home, 'Library/Caches/TemporaryItems/avd/running'));
  return names.flatMap((name) => Number(/^pid_(\d+)\.ini$/.exec(name)?.[1] ?? 0) || []);
}
