import type { BrowserContext, Page } from 'playwright-core';
import { type BrowserState, keepStateOfSite, readBrowserState } from '../browser/browser-state.ts';
import type { VisibleBrowser } from '../browser/visible-browser.ts';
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
  private readonly browser: VisibleBrowser;
  private readonly targetUrl: string;

  constructor(browser: VisibleBrowser, targetUrl: string) {
    this.browser = browser;
    this.targetUrl = targetUrl;
  }

  /** Resolves when the window is gone, whoever closed it. */
  get closed() {
    return this.browser.closed;
  }

  /** Throws when the user does not seem to be signed in yet. The window then stays open. */
  async readSignIn(): Promise<SignIn> {
    const connection = await this.browser.connect();
    try {
      return await this.readFrom(connection.contexts().flatMap((context) => context.pages()));
    } finally {
      await connection.close().catch(() => {});
    }
  }

  close() {
    return this.browser.close();
  }

  private async readFrom(pages: Page[]): Promise<SignIn> {
    const { origin } = new URL(this.targetUrl);
    const pagesOfApp = pages.filter((candidate) => candidate.url().startsWith(origin + '/'));
    if (!pagesOfApp.length) throw Error(`Go back to ${origin} in the sign-in window, then save.`);
    const page = await findSignedInPage(pagesOfApp);
    if (!page) throw Error('This is still the sign-in page. Finish signing in, then save.');
    const path = pagePath(page.url());
    await visitOrigin(page.context(), origin);
    const state = keepStateOfSite(await readBrowserState(page.context()), origin);
    const isEmpty = !state.cookies.length && !state.origins.length;
    if (isEmpty)
      throw Error(
        'The app stored nothing that a tester could reuse. Probe can keep cookies, local storage and IndexedDB.',
      );
    return { origin, path, state };
  }
}

/** The user may have left the sign-in page open in another tab. */
async function findSignedInPage(pages: Page[]) {
  for (const page of pages.toReversed()) if (!(await isSignInPage(page))) return page;
  return null;
}

/** Playwright reads the storage of sites that it saw loading, and the user's pages loaded before it connected. */
async function visitOrigin(context: BrowserContext, origin: string) {
  const page = await context.newPage();
  try {
    // Otherwise the app's service worker could answer, and run the app in this page.
    const devTools = await context.newCDPSession(page);
    await devTools.send('Network.enable');
    await devTools.send('Network.setBypassServiceWorker', { bypass: true });
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
    await page.goto(origin);
  } finally {
    await page.close().catch(() => {});
  }
}
