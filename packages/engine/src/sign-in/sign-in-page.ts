import type { Page } from 'playwright-core';
import { pagePath } from '../exploration/page-identity.ts';

const SIGN_IN_PATH = /\/(?:log-?in|sign-?in|sso|auth)\/?$/i;

function asksForPassword(page: Page) {
  return page.locator('input[type=password]').filter({ visible: true }).count().then(Boolean);
}

/** The first step of some forms asks for an email address only, so the address of the page counts as well. */
export async function isSignInPage(page: Page) {
  return SIGN_IN_PATH.test(pagePath(page.url())) || (await asksForPassword(page));
}
