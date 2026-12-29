// The disk of a device after somebody signed in. It holds the app, its data and the keys that Android protects, and
// moves as a whole: no token, cookie or key is ever taken out of it. While it is open it only exists in the encrypted
// volume of the run, and otherwise as one encrypted file.
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, open, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { finished, pipeline } from 'node:stream/promises';
import type { Readable, Writable } from 'node:stream';
import { cloneFolder } from '../../../../../eval/android/ownership/setup.ts';
import { type Side, avdFolderOf, homeOf } from '../../../../../eval/android/ownership/side.ts';
import { work } from '../../../../../eval/android/ownership/work.ts';
import type { SealedDevice } from '../device.ts';
import { DeviceError } from './device-error.ts';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** Android accepts commands only from the key it got to know at its first start. */
const KEY_FILES = ['adbkey', 'adbkey.pub'];

const diskOf = (side: Side) => path.join(avdFolderOf(side), 'g1.avd');
/** Never started, so every start from it is the same. */
const baselineOf = (side: Side) => path.join(avdFolderOf(side), 'baseline.avd');
const keyFolderOf = (side: Side) => path.join(homeOf(side), '.android');

/** The device has to be shut down. */
export async function keepBaseline(side: Side) {
  await rm(baselineOf(side), { recursive: true, force: true });
  await cloneFolder(diskOf(side), baselineOf(side));
  for (const file of KEY_FILES) await copyFile(path.join(keyFolderOf(side), file), path.join(baselineOf(side), file));
}

/** What the last start left on the disk is gone. */
export async function returnToBaseline(side: Side) {
  await rm(diskOf(side), { recursive: true, force: true });
  await cloneFolder(baselineOf(side), diskOf(side));
}

/** Not compressed: Android has encrypted it already. The holes of the disk images take no space. */
export async function sealBaseline(side: Side, { file, dataKey, owner }: SealedDevice) {
  const tar = spawn('/usr/bin/tar', ['-cf', '-', '-C', baselineOf(side), '.'], pipeOptions('stdout'));
  await seal(tar.stdout!, file, { dataKey, owner }).catch((error: unknown) => {
    tar.kill();
    throw error;
  });
  await requireSuccess(tar);
}

/** Before the ADB server starts, because the device only knows the key it was saved with. */
export async function unsealBaseline(side: Side, { file, dataKey, owner }: SealedDevice) {
  const baseline = baselineOf(side);
  await mkdir(baseline, { mode: 0o700 });
  const tar = spawn('/usr/bin/tar', ['-xf', '-', '-C', baseline], pipeOptions('stdin'));
  tar.stdin!.on('error', () => {}); // its exit code says why
  // The seal is checked at the end of the file, and nothing in the folder is used before.
  await unseal(file, tar.stdin!, { dataKey, owner }).catch((cause: unknown) => {
    tar.kill();
    throw new DeviceError('The saved sign-in could not be opened. Sign in again from New session', { cause });
  });
  await requireSuccess(tar);
  for (const name of KEY_FILES) await copyFile(path.join(baseline, name), path.join(keyFolderOf(side), name));
  await returnToBaseline(side);
}

type SealKey = Pick<SealedDevice, 'dataKey' | 'owner'>;

export async function seal(content: Readable, file: string, { dataKey, owner }: SealKey) {
  const initVector = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, Buffer.from(dataKey, 'hex'), initVector).setAAD(Buffer.from(owner));
  const output = createWriteStream(file, { flags: 'wx', mode: 0o600 });
  output.write(initVector);
  await pipeline(content, cipher, output, { end: false, signal: work.signal });
  output.end(cipher.getAuthTag());
  await finished(output);
}

export async function unseal(file: string, target: Writable, { dataKey, owner }: SealKey) {
  const { size } = await stat(file);
  if (size <= IV_BYTES + TAG_BYTES) throw Error('The file is too short');
  const [initVector, tag] = [await readPart(file, 0, IV_BYTES), await readPart(file, size - TAG_BYTES, TAG_BYTES)];
  const decipher = createDecipheriv(ALGORITHM, Buffer.from(dataKey, 'hex'), initVector, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(owner)).setAuthTag(tag);
  const content = createReadStream(file, { start: IV_BYTES, end: size - TAG_BYTES - 1 });
  await pipeline(content, decipher, target, { signal: work.signal });
}

async function readPart(file: string, position: number, length: number) {
  const handle = await open(file);
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, position);
    if (bytesRead !== length) throw Error('The file is too short');
    return buffer;
  } finally {
    await handle.close();
  }
}

/** Its messages would name files, and go nowhere. */
function pipeOptions(end: 'stdin' | 'stdout') {
  work.signal.throwIfAborted();
  const [input, output] = [end === 'stdin' ? 'pipe' : 'ignore', end === 'stdout' ? 'pipe' : 'ignore'] as const;
  return { stdio: [input, output, 'ignore'] as ['pipe' | 'ignore', 'pipe' | 'ignore', 'ignore'], env: {} };
}

async function requireSuccess(tar: ReturnType<typeof spawn>) {
  if (tar.exitCode === null && tar.signalCode === null) await once(tar, 'exit');
  if (tar.exitCode !== 0) throw new DeviceError('The state of the device could not be copied');
}
