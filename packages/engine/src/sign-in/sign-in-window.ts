import type { Browser, Page } from 'playwright-core';
import { type BrowserState, keepStateOfSite, readBrowserState } from '../browser/browser-state.ts';
import { isSignInPage } from './sign-in-page.ts';
import { pagePath } from '../exploration/page-identity.ts';

/** What is saved of a signed-in browser. */
export interface SignIn {
  origin: string;
  /** Where the user was when it was saved: a page that needs the sign-in. */
  path: string;
  state: BrowserState;
}

/**
 * A visible browser window in which the user signs in. It has no address limits, because a sign-in may lead
 * through other sites. No tester ever uses it.
 */
export class SignInWindow {
  /** Resolves when the window is gone, whoever closed it. */
  readonly closed: Promise<void>;
  private readonly browser: Browser;
  private readonly targetUrl: string;
  private readonly pages = new Set<Page>();

  constructor(browser: Browser, targetUrl: string) {
    this.browser = browser;
    this.targetUrl = targetUrl;
    this.closed = new Promise((resolve) => browser.once('disconnected', () => resolve()));
  }

  async open() {
    const context = await this.browser.newContext({ viewport: null, acceptDownloads: false });
    context.on('page', (page) => this.watch(page));
    const page = await context.newPage();
    await page.goto(this.targetUrl, { waitUntil: 'domcontentloaded' });
  }

  /** Throws when the user does not seem to be signed in yet. The window then stays open. */
  async readSignIn(): Promise<SignIn> {
    const { origin } = new URL(this.targetUrl);
    const page = [...this.pages].findLast((candidate) => candidate.url().startsWith(origin + '/'));
    if (!page) throw Error(`Go back to ${origin} in the sign-in window, then save.`);
    if (await isSignInPage(page)) throw Error('This is still the sign-in page. Finish signing in, then save.');
    const state = keepStateOfSite(await readBrowserState(page.context()), origin);
    const isEmpty = !state.cookies.length && !state.origins.length;
    if (isEmpty)
      throw Error(
        'The app stored nothing that a tester could reuse. Probe can keep cookies, local storage and IndexedDB.',
      );
    return { origin, path: pagePath(page.url()), state };
  }

  async close() {
    await this.browser.close().catch(() => {});
    await this.closed;
  }

  /** On macOS the browser keeps running after its last window has closed. */
  private watch(page: Page) {
    this.pages.add(page);
    page.on('close', () => {
      this.pages.delete(page);
      if (!this.pages.size) void this.close();
    });
  }
}
