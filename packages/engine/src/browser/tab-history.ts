import type { Page } from 'playwright-core';

/**
 * Throws when Back would leave the app for the empty page that every new tab starts on.
 * A visitor's Back button is disabled there, so the blank page would look like a bug of the app.
 */
export async function assertHasEarlierPage(page: Page) {
  const devTools = await page.context().newCDPSession(page);
  try {
    const { currentIndex, entries } = await devTools.send('Page.getNavigationHistory');
    const firstAppPage = entries[0]?.url === 'about:blank' ? 1 : 0;
    if (currentIndex <= firstAppPage)
      throw Error('There is no earlier page in this tab. This is not a bug: Back works after moving to another page.');
  } finally {
    await devTools.detach().catch(() => {});
  }
}
