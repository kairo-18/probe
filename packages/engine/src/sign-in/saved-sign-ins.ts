import type { Browser } from 'playwright-core';
import type { Project } from '@probe/contract';
import type { VisibleBrowser } from '../browser/visible-browser.ts';
import type { ProjectServers } from '../projects/project-servers.ts';
import type { Store } from '../storage/store.ts';
import { decrypt, encrypt } from './encryption.ts';
import type { ReadEncryptionKey } from './encryption-key.ts';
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
  cancellation: AbortController;
  /** Set as soon as the browser starts. */
  browser?: Promise<VisibleBrowser>;
  window?: SignInWindow;
}

/** The sign-in of each project: saved from a window in which the user signs in, reused by testers and replays. */
export class SavedSignIns {
  private readonly options: SavedSignInsOptions;
  private current?: OpenedWindow;
  /** Settles when every window that was cancelled or replaced is gone. */
  private closing: Promise<unknown> = Promise.resolve();

  constructor(options: SavedSignInsOptions) {
    this.options = options;
  }

  // ---------- the window ----------

  async openWindow(project: Project) {
    const { projectServers, shutdown, openVisibleBrowser } = this.options;
    const previous = this.current;
    const opening: OpenedWindow = { projectId: project.id, cancellation: new AbortController() };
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
    const { projectId, window } = current;
    const signIn = await window.readSignIn();
    if (!(await isStillSignedIn(await getBrowser(), signIn, store.settings.localOnly)))
      throw Error('The app asks to sign in again in a new browser, so Probe cannot reuse this sign-in.');
    store.saveSignIn(projectId, encrypt(JSON.stringify(signIn), await readKey(), projectId));
    const project = store.saveProject({ ...store.get('projects', projectId), signInSavedAt: Date.now() });
    await window.close();
    return project;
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

  // ---------- the saved sign-in ----------

  remove(projectId: string): Project {
    const { store } = this.options;
    store.removeSignIn(projectId);
    return store.saveProject({ ...store.get('projects', projectId), signInSavedAt: null });
  }

  /** The browser state to start with. Throws unless the app still accepts it. */
  async readWorkingState(projectId: string, targetUrl: string) {
    const { store, getBrowser } = this.options;
    const signIn = await this.read(projectId);
    if (new URL(targetUrl).origin !== signIn.origin)
      throw Error(`The saved sign-in only works on ${signIn.origin}, not on ${new URL(targetUrl).origin}.`);
    if (await isStillSignedIn(await getBrowser(), signIn, store.settings.localOnly)) return signIn.state;
    throw Error('The saved sign-in no longer works. Sign in again from New session.');
  }

  private async read(projectId: string): Promise<SignIn> {
    const { store, readKey } = this.options;
    const encrypted = store.findSignIn(projectId);
    if (!encrypted) throw Error('There is no saved sign-in. Sign in from New session.');
    try {
      return JSON.parse(decrypt(encrypted, await readKey(), projectId));
    } catch (error) {
      throw Error('The saved sign-in could not be read. Sign in again from New session.', { cause: error });
    }
  }
}
