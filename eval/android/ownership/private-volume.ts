// An encrypted volume inside a run folder, for a device that holds somebody's sign-in. Only this process knows the
// passphrase, so whatever is left behind by a crash or a power cut cannot be opened again.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { work } from './work.ts';

const run = promisify(execFile);
const HDIUTIL = '/usr/bin/hdiutil';
/** The file only takes the space that is used. */
const MAX_SIZE = '24g';
const TIMEOUT_MS = 60_000;
const limits = { timeout: TIMEOUT_MS };

/** `folder` becomes the volume. It must not exist yet. */
export async function createPrivateVolume(folder: string) {
  const image = `${folder}.sparseimage`;
  const passphrase = randomBytes(32).toString('hex');
  const kind = ['-type', 'SPARSE', '-fs', 'APFS', '-encryption', 'AES-256', '-volname', path.basename(folder)];
  await runWithInput(['create', '-quiet', '-size', MAX_SIZE, ...kind, '-stdinpass', image], passphrase);
  await mkdir(folder, { mode: 0o700 });
  await runWithInput(['attach', '-quiet', '-nobrowse', '-stdinpass', '-mountpoint', folder, image], passphrase);
}

/** Other processes can read arguments, so the passphrase goes through standard input. */
async function runWithInput(args: string[], input: string) {
  work.signal.throwIfAborted();
  const running = run(HDIUTIL, args, { timeout: TIMEOUT_MS, signal: work.signal });
  running.child.stdin?.end(input);
  await running;
}

/** Throws when one stays, so that nobody deletes files below it. */
export async function detachVolumes(folder: string) {
  for (const volume of await listVolumes(folder)) await run(HDIUTIL, ['detach', '-quiet', '-force', volume], limits);
  if ((await listVolumes(folder)).length > 0) throw Error('A private volume is still mounted');
}

async function listVolumes(folder: string) {
  return findVolumes((await run('/sbin/mount', [], limits)).stdout, folder);
}

export function findVolumes(mounts: string, folder: string) {
  const places = [...mounts.matchAll(/^\S+ on (.+) \([^()]*\)$/gm)].map(([, place = '']) => place);
  return places.filter((place) => place.startsWith(folder + path.sep));
}
