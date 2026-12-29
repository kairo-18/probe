// Saved users as files: an encrypted image each, and its passphrase wrapped with a key that only this process has. It
// stands in for the encrypted disk image of the plan, so that isolation and deletion act on real files.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DELETION_STEPS } from './sign-in-rules.ts';

const ALGORITHM = 'aes-256-gcm';
type DeletionStep = (typeof DELETION_STEPS)[number];

export class SimulatedVault {
  #folder: string;
  #key = randomBytes(32);
  #jobs = new Map<string, number>();
  readonly endedSteps: DeletionStep[] = [];

  constructor(folder: string) {
    this.#folder = folder;
  }

  async save(user: string, state: string) {
    await mkdir(this.#folder, { recursive: true });
    const passphrase = randomBytes(32);
    await writeFile(this.#fileOf(user, 'image'), encrypt(Buffer.from(state), passphrase, user));
    await writeFile(this.#fileOf(user, 'passphrase'), encrypt(passphrase, this.#key, user));
  }

  /** Clones the state into a mounted folder. Refused once the deletion has begun. */
  async mount(user: string) {
    const names = await readdir(this.#folder);
    if (names.includes(`${user}.deleting`) || !names.includes(`${user}.image`)) return null;
    const passphrase = decrypt(await readFile(this.#fileOf(user, 'passphrase')), this.#key, user);
    const state = decrypt(await readFile(this.#fileOf(user, 'image')), passphrase, user);
    const mounted = this.#fileOf(user, 'mounted');
    await mkdir(mounted, { recursive: true });
    await writeFile(path.join(mounted, 'state'), state);
    this.#jobs.set(user, (this.#jobs.get(user) ?? 0) + 1);
    return { folder: mounted, state: state.toString('utf8') };
  }

  /** Ends after `crashAfter`, as if the process had died there. */
  async delete(
    user: string,
    { crashAfter = null, skip = null }: { crashAfter?: string | null; skip?: string | null } = {},
  ) {
    const steps: Record<DeletionStep, () => Promise<unknown> | void> = {
      'refuse-new-use': () => writeFile(this.#fileOf(user, 'deleting'), ''),
      'stop-jobs': () => void this.#jobs.delete(user),
      unmount: () => rm(this.#fileOf(user, 'mounted'), { recursive: true, force: true }),
      'delete-passphrase': () => rm(this.#fileOf(user, 'passphrase'), { force: true }),
      'delete-image': () => rm(this.#fileOf(user, 'image'), { force: true }),
    };
    for (const step of DELETION_STEPS) {
      if (step !== skip) await steps[step]();
      this.endedSteps.push(step);
      if (step === crashAfter) return;
    }
  }

  /** What the next start of Probe does. */
  async finishDeletions() {
    const names = await readdir(this.#folder);
    const unfinished = names.filter((name) => name.endsWith('.deleting')).map((name) => name.replace('.deleting', ''));
    for (const user of unfinished) await this.delete(user);
  }

  async countLeft(user: string) {
    const names = await readdir(this.#folder);
    const count = (kind: string) => names.filter((name) => name === `${user}.${kind}`).length;
    return {
      jobs: this.countJobs(user),
      mounts: count('mounted'),
      passphrases: count('passphrase'),
      images: count('image'),
    };
  }

  countJobs(user: string) {
    return this.#jobs.get(user) ?? 0;
  }

  #fileOf(user: string, kind: 'image' | 'passphrase' | 'mounted' | 'deleting') {
    return path.join(this.#folder, `${user}.${kind}`);
  }
}

/** `owner` is not secret: it keeps the data of one user from being read as that of another. */
function encrypt(content: Buffer, key: Buffer, owner: string) {
  const vector = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, vector).setAAD(Buffer.from(owner));
  const encrypted = Buffer.concat([cipher.update(content), cipher.final()]);
  return Buffer.concat([vector, cipher.getAuthTag(), encrypted]);
}

function decrypt(bytes: Buffer, key: Buffer, owner: string) {
  const decipher = createDecipheriv(ALGORITHM, key, bytes.subarray(0, 12), { authTagLength: 16 })
    .setAAD(Buffer.from(owner))
    .setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}
