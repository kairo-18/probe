import type { Page } from 'playwright-core';
import type { BrowserTab } from '../browser/browser-tab.ts';

const MAX_SNAPSHOT_LENGTH = 100_000;

export interface PageSummary {
  title: string;
  /** Paths of same-origin links. */
  links: string[];
  /** Name of the open dialog, if there is one. */
  dialog?: string;
}

/** The page as an accessibility tree with refs, masked. '' when it cannot be read. */
export async function readMaskedSnapshot({ page, mask }: BrowserTab) {
  const snapshot = await page
    .locator('body')
    .ariaSnapshot({ mode: 'ai', timeout: 1500 })
    .catch(() => '');
  return mask.maskText(snapshot).slice(0, MAX_SNAPSHOT_LENGTH);
}

/** What the exploration map needs to know about the page, or null when it cannot be read. */
export function readPageSummary(page: Page): Promise<PageSummary | null> {
  return page
    .evaluate(() => {
      const sameOriginLinks = [...document.links].filter((link) => link.origin === location.origin).slice(0, 100);
      const openDialogs = [...document.querySelectorAll('dialog[open],[role=dialog]')].filter(
        (dialog) => dialog.getClientRects().length,
      );
      const dialogNames = openDialogs.map(
        (dialog) => dialog.getAttribute('aria-label') || dialog.querySelector('h1,h2,h3')?.textContent || 'Open dialog',
      );
      return {
        title: document.querySelector('h1,h2')?.textContent?.trim() || document.title,
        links: sameOriginLinks.map((link) => link.pathname + (/^#!?\/./.test(link.hash) ? link.hash : '')),
        dialog: dialogNames[0],
      };
    })
    .catch(() => null);
}
