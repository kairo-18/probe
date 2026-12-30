import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Project, SignInUser } from '@probe/contract';
import { findUser, nextFreeName } from '../../shared/sign-in-users.ts';
import { decrypt, encrypt } from '../../sign-in/encryption.ts';
import type { ReadEncryptionKey } from '../../sign-in/encryption-key.ts';
import type { Store } from '../../storage/store.ts';
import type { OpenSignInDevice, SavedUser, SignInDevice, SignInSigns } from '../device.ts';
import { findOrCreateAndroidProject } from '../android-project.ts';
import { type AppNetwork, networkOf } from '../app-network.ts';

export interface AndroidSignInsOptions {
  store: Store;
  readKey: ReadEncryptionKey;
  shutdown: AbortSignal;
  open: OpenSignInDevice;
}

/** What is saved of a user, encrypted. The state of the device is in a file of its own, which only `dataKey` opens. */
interface SavedSignIn {
  dataKey: string;
  signs: SignInSigns;
}

interface OpenedWindow {
  network: AppNetwork;
  /** Who signs in. Absent = a new user without a name of its own. */
  userName?: string;
  cancellation: AbortController;
  device?: SignInDevice;
  project?: Project;
  isSaving?: boolean;
  /** The emulator ended, whoever caused it. */
  isOver?: boolean;
}

export interface SignInRequest {
  apk: string;
  localPorts?: number[];
  hasInternet?: boolean;
  name?: string;
}

/** The users of Android apps: saved from an emulator in which someone signs in, and used by every start as that user. */
export class AndroidSignIns {
  private readonly options: AndroidSignInsOptions;
  private current?: OpenedWindow;
  private gone: Promise<void> = Promise.resolve();

  constructor(options: AndroidSignInsOptions) {
    this.options = options;
  }

  // ---------- the window ----------

  /**
   * `closed` settles when the emulator is gone. Nothing else may use Android before.
   * A cancel counts from now on, so also while `prepare` runs.
   */
  openWindow({ apk, name, ...request }: SignInRequest, prepare: () => Promise<void>) {
    const { shutdown, open, store } = this.options;
    const network = networkOf(request);
    const window: OpenedWindow = { network, userName: name, cancellation: new AbortController() };
    this.current = window;
    const signal = AbortSignal.any([shutdown, window.cancellation.signal]);
    const opening = prepare().then(() => {
      signal.throwIfAborted();
      return open(apk, signal, network);
    });
    const opened = opening.then(async (device) => {
      try {
        signal.throwIfAborted();
        window.project = findOrCreateAndroidProject(store, device.build);
      } catch (error) {
        await device.close();
        throw error;
      }
      window.device = device;
      return window.project;
    });
    this.gone = this.waitForEnd(window, opening);
    return { opened, closed: this.gone };
  }

  private async waitForEnd(window: OpenedWindow, opening: Promise<SignInDevice>) {
    try {
      const device = await opening;
      await device.closed;
      window.isOver = true;
      await device.close();
    } catch {
      // Whoever opened, saves or cancels hears about it.
    } finally {
      if (this.current === window) this.current = undefined;
    }
  }

  windowClosed() {
    return this.gone;
  }

  async save(accountText?: string): Promise<Project> {
    const { current: window } = this;
    if (!window?.device || !window.project) throw Error('The sign-in window is closed. Open it again to sign in.');
    if (window.isSaving) throw Error('The sign-in is being saved.');
    window.isSaving = true;
    try {
      const project = await this.saveFrom(window.device, window.project.id, window, accountText);
      await window.device.close();
      await this.gone;
      return project;
    } catch (error) {
      // Callers may then rely on the window: it is either open again or gone for good.
      if (window.isOver) await this.gone;
      throw error;
    } finally {
      window.isSaving = false;
    }
  }

  private async saveFrom(device: SignInDevice, projectId: string, window: OpenedWindow, accountText?: string) {
    const { store, readKey, shutdown } = this.options;
    const { signIns } = store.get('projects', projectId);
    const name = window.userName ?? nextFreeName(signIns);
    const known = findUser(signIns, name);
    const key = await readKey();
    const account = known ? this.sameAccount(known, key, accountText) : accountText;
    const user: SignInUser = {
      id: known?.id ?? crypto.randomUUID(),
      name: known?.name ?? name,
      savedAt: Date.now(),
      android: {
        localPorts: window.network.localPorts,
        ...(window.network.hasInternet ? { hasInternet: true } : {}),
        isAccountChecked: !!account,
        buildDigest: device.build.digest,
      },
    };
    const file = store.sealedDevicePath(user);
    await createPrivateFolder(path.dirname(file));
    const dataKey = randomBytes(32).toString('hex');
    const signs = await device.save({ file, dataKey, owner: user.id }, account);
    let isSaved = false;
    try {
      for (const signal of [window.cancellation.signal, shutdown]) signal.throwIfAborted();
      const saved = encrypt(JSON.stringify({ dataKey, signs } satisfies SavedSignIn), key, user.id);
      const project = store.updateProject(projectId, (current) => {
        const changed = withUser(current, user, !!known);
        store.saveSignIn(user.id, saved);
        return changed;
      });
      isSaved = true;
      store.removeSealedDevices(user.id, user);
      return project;
    } catch (error) {
      // The device is shut down for good, so there is no window to go back to.
      if (!isSaved) await rm(file, { force: true });
      await device.close();
      throw error;
    }
  }

  /** Bugs refer to a user by its ID, so another account may not take its place. */
  private sameAccount(user: SignInUser, key: Buffer, accountText?: string) {
    if (!user.android?.isAccountChecked) return accountText;
    const known = this.read(user, key).signs.accountText;
    if (accountText && accountText !== known)
      throw Error(`${user.name} was saved with another account text. Add another account as a new user.`);
    return known;
  }

  async cancel() {
    this.current?.cancellation.abort(Error('The sign-in was cancelled.'));
    await this.gone;
  }

  usesProject(projectId: string) {
    return this.current?.project?.id === projectId;
  }

  // ---------- the saved users ----------

  /** The state that a run as this user starts from. `network` is that of the run. */
  async open(userId: string, network: AppNetwork): Promise<{ user: SignInUser; state: SavedUser }> {
    const { store, readKey } = this.options;
    const project = store.listProjects().find(({ signIns }) => signIns.some(({ id }) => id === userId));
    const user = project?.signIns.find(({ id }) => id === userId);
    if (!project || !user?.android)
      throw Error('The saved user was removed. One added later may be another account, so test again with that.');
    requireSameNetwork(user.name, networkOf(user.android), network);
    const { dataKey, signs } = this.read(user, await readKey());
    const state = { file: store.sealedDevicePath(user), dataKey, owner: user.id, signs, appAddress: project.url };
    return { user, state };
  }

  private read(user: SignInUser, key: Buffer): SavedSignIn {
    const encrypted = this.options.store.findSignIn(user.id);
    try {
      return JSON.parse(decrypt(encrypted ?? '', key, user.id));
    } catch (cause) {
      throw Error(`The saved sign-in of ${user.name} could not be read. Remove it and sign in again.`, { cause });
    }
  }
}

/** Otherwise the app could not reach the server that knows its sign-in, and would look signed out. */
function requireSameNetwork(name: string, needed: AppNetwork, { localPorts, hasInternet }: AppNetwork) {
  const saved = needed.localPorts;
  if (!isSameSet(saved, localPorts))
    throw Error(
      `${name} was saved with ${saved.length ? `local ports ${saved.join(', ')}` : 'no local ports'}. Use the same, or sign in again.`,
    );
  if (needed.hasInternet !== hasInternet)
    throw Error(
      `${name} was saved ${needed.hasInternet ? 'with' : 'without'} internet. Switch it ${needed.hasInternet ? 'on' : 'off'}, or sign in again.`,
    );
}

const isSameSet = (one: number[], other: number[]) =>
  one.length === other.length && one.every((port) => other.includes(port));

/** A known user keeps its place in the list. The list can have changed while the user was saved. */
function withUser(project: Project, user: SignInUser, isRenewed: boolean): Project {
  const others = project.signIns.filter(({ id }) => id !== user.id);
  if (findUser(others, user.name)) throw Error(`${user.name} was saved already.`);
  if (!isRenewed) return { ...project, signIns: [...others, user] };
  if (others.length === project.signIns.length)
    throw Error(`${user.name} was removed meanwhile. Sign in as a new user.`);
  return { ...project, signIns: project.signIns.map((other) => (other.id === user.id ? user : other)) };
}

/** Sign-ins only work on this Mac, so a backup would only be one more copy of them. */
async function createPrivateFolder(folder: string) {
  const created = await mkdir(folder, { recursive: true, mode: 0o700 });
  // It takes about 10 s, and a sign-in is safe without it: the key is not in the backup.
  if (created) execFile('/usr/bin/tmutil', ['addexclusion', folder], { timeout: 60_000 }, () => {}).unref();
}
