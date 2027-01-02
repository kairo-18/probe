import type { Browser } from 'playwright-core';
import type { Project, SignInUser, Tester } from '@probe/contract';
import { findTokens } from '../browser/browser-state.ts';
import type { VisibleBrowser } from '../browser/visible-browser.ts';
import type { ProjectServers } from '../projects/project-servers.ts';
import type { Store } from '../storage/store.ts';
import { decrypt, encrypt } from './encryption.ts';
import type { ReadEncryptionKey } from './encryption-key.ts';
import { findUser, nextFreeName } from '../shared/sign-in-users.ts';
import { isStillSignedIn } from './sign-in-check.ts';
import { type SignIn, SignInWindow } from './sign-in-window.ts';

export interface SavedSignInsOptions {
  store: Store;
  projectServers: ProjectServers;
  shutdown: AbortSignal;
  readKey: ReadEncryptionKey;
  getBrowser: () => Promise<Browser>;
  /** A browser of its own, which the user can see. */
  openVisibleBrowser: (url: string, signal: AbortSignal) => Promise<VisibleBrowser>;
}

interface OpenedWindow {
  projectId: string;
  /** Who signs in. Absent = a new user without a name of its own. */
  userName?: string;
  cancellation: AbortController;
  /** Set as soon as the browser starts. */
  browser?: Promise<VisibleBrowser>;
  isSaved?: boolean;
  window?: SignInWindow;
}

/** The users of each project: saved from a window in which someone signs in, reused by testers and replays. */
export class SavedSignIns {
  private readonly options: SavedSignInsOptions;
  private current?: OpenedWindow;
  /** Settles when every window that was cancelled or replaced is gone. */
  private closing: Promise<unknown> = Promise.resolve();

  constructor(options: SavedSignInsOptions) {
    this.options = options;
  }

  // ---------- the window ----------

  async openWindow(project: Project, userName?: string) {
    const { projectServers, shutdown, openVisibleBrowser } = this.options;
    const previous = this.current;
    const opening: OpenedWindow = { projectId: project.id, userName, cancellation: new AbortController() };
    // Before waiting for anything, so that a cancel from now on reaches this window.
    this.current = opening;
    const isCancelled = () => shutdown.aborted || this.current !== opening;
    try {
      await this.closeWindow(previous);
      if (isCancelled()) throw Error('The sign-in was cancelled.');
      await projectServers.ensureReady(project, isCancelled);
      if (isCancelled()) throw Error('The sign-in was cancelled.');
      opening.browser = openVisibleBrowser(project.url, opening.cancellation.signal);
      const window = new SignInWindow(await opening.browser, project.url);
      opening.window = window;
      void window.closed.then(() => this.release(opening));
      if (isCancelled()) throw Error('The sign-in was cancelled.');
    } catch (error) {
      await opening.window?.close();
      this.release(opening);
      throw error;
    }
  }

  async windowClosed() {
    await this.current?.window?.closed;
  }

  async saveFromWindow(): Promise<Project> {
    const { store, readKey, getBrowser } = this.options;
    const { current } = this;
    if (!current?.window) throw Error('The sign-in window is closed. Open it again to sign in.');
    const { window } = current;
    const signIn = await window.readSignIn();
    if (!(await isStillSignedIn(await getBrowser(), signIn, store.settings.localOnly)))
      throw Error('The app asks to sign in again in a new browser, so Probe cannot reuse this sign-in.');
    const project = this.saveUser(current, signIn, await readKey());
    await window.close();
    return project;
  }

  private saveUser(opened: OpenedWindow, signIn: SignIn, key: Buffer) {
    // Reading the browser took a while: the user may have cancelled, saved twice or moved the project meanwhile.
    if (opened.cancellation.signal.aborted || opened.isSaved)
      throw Error('The sign-in was cancelled or saved already.');
    const { store } = this.options;
    const saved = store.updateProject(opened.projectId, (project) => {
      if (new URL(project.url).origin !== signIn.origin)
        throw Error('The address of the project has changed. Sign in again.');
      return this.withUser(project, opened.userName, signIn, key);
    });
    opened.isSaved = true;
    return saved;
  }

  /** A known name keeps its ID and its place in the list. */
  private withUser(project: Project, userName: string | undefined, signIn: SignIn, key: Buffer): Project {
    const { store } = this.options;
    const name = userName ?? nextFreeName(project.signIns);
    const known = findUser(project.signIns, name);
    const user: SignInUser = { id: known?.id ?? crypto.randomUUID(), name: known?.name ?? name, savedAt: Date.now() };
    store.saveSignIn(user.id, encrypt(JSON.stringify(signIn), key, user.id));
    const signIns = known
      ? project.signIns.map((other) => (other === known ? user : other))
      : [...project.signIns, user];
    return { ...project, signIns };
  }

  async cancel() {
    const { current } = this;
    this.current = undefined;
    await this.closeWindow(current);
  }

  private async closeWindow(opened?: OpenedWindow) {
    opened?.cancellation.abort();
    const closeBrowser = opened?.browser?.then(
      (browser) => browser.close(),
      () => {},
    );
    this.closing = Promise.all([this.closing, closeBrowser]);
    await this.closing;
  }

  usesProject(projectId: string) {
    return this.current?.projectId === projectId;
  }

  private release(opened: { projectId: string }) {
    if (this.current === opened) this.current = undefined;
    this.options.projectServers.stopIfUnused(opened.projectId);
  }

  // ---------- the saved users ----------

  remove(projectId: string, userId: string): Project {
    const { store } = this.options;
    return store.updateProject(projectId, (project) => {
      if (project.signIns.some((user) => user.id === userId)) store.removeSignIn(userId);
      return { ...project, signIns: project.signIns.filter((user) => user.id !== userId) };
    });
  }

  /** The browser state that a user starts with. Throws unless the app still accepts it. */
  async readWorkingState(projectId: string, tester: Tester, targetUrl: string) {
    const { store, getBrowser } = this.options;
    const userName = tester.signInAs;
    const signIn = await this.read(projectId, tester);
    if (new URL(targetUrl).origin !== signIn.origin)
      throw Error(
        `The saved sign-in of ${userName} only works on ${signIn.origin}, not on ${new URL(targetUrl).origin}.`,
      );
    if (await isStillSignedIn(await getBrowser(), signIn, store.settings.localOnly)) return signIn.state;
    throw Error(`The saved sign-in of ${userName} no longer works. Sign in again from New session.`);
  }

  /**
   * Tokens of every saved user in a session so replays mask sibling users' secrets too.
   * Fails closed if any session saved user's sign-in was removed or cannot be decrypted.
   */
  async readSessionTokens(projectId: string, testers: Tester[]): Promise<string[]> {
    const seenUsers = new Set<string>();
    const tokens = new Set<string>();
    for (const tester of testers) {
      if (!tester.signInAs) continue;
      const key = tester.signInId ?? tester.signInAs;
      if (seenUsers.has(key)) continue;
      seenUsers.add(key);
      const signIn = await this.read(projectId, tester);
      for (const token of findTokens(signIn.state)) tokens.add(token);
    }
    return [...tokens];
  }

  private async read(projectId: string, { signInAs: userName, signInId }: Tester): Promise<SignIn> {
    const { store, readKey } = this.options;
    const user = store.get('projects', projectId).signIns.find(({ id }) => id === signInId);
    const encrypted = user && store.findSignIn(user.id);
    if (!encrypted)
      throw Error(
        `The sign-in of ${userName} that was used here was removed. One added later may be another account, so test again with that.`,
      );
    try {
      return JSON.parse(decrypt(encrypted, await readKey(), user.id));
    } catch (error) {
      throw Error(`The saved sign-in of ${userName} could not be read. Sign in again from New session.`, {
        cause: error,
      });
    }
  }
}
