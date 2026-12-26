import type { Browser } from 'playwright-core';
import { VIEWPORTS } from '@probe/contract';
import { openTab } from '../browser/browser-tab.ts';
import { isSignInPage } from './sign-in-page.ts';
import { LEAVES_ORIGIN } from '../safety/network-scope.ts';
import type { SignIn } from './sign-in-window.ts';

/**
 * Opens the page on which the sign-in was saved. An app that no longer accepts it shows a password field,
 * or leads to a sign-in page, here or on another site.
 */
export async function isStillSignedIn(browser: Browser, signIn: SignIn, localOnly: boolean) {
  const { origin, path, state } = signIn;
  const tab = await openTab(browser, {
    targetUrl: origin,
    viewport: VIEWPORTS.desktop,
    localOnly,
    instructions: '',
    signInState: state,
  });
  try {
    await tab.act({ do: 'goto', path });
    return !(await isSignInPage(tab.page));
  } catch (error) {
    if (String(error).includes(LEAVES_ORIGIN)) return false;
    throw error;
  } finally {
    await tab.close();
  }
}
