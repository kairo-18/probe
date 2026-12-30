import type { Locator as PageElement, Page } from 'playwright-core';
import type { Box, Locator } from '@probe/contract';

type AriaRole = Parameters<Page['getByRole']>[0];

/** Finds the element a stored locator points at: by role and name, otherwise by CSS. */
export function locate(page: Page, locator: Locator): PageElement {
  const matches = locator.role ? locateByRole(page, locator) : locateByCss(page, locator);
  return locator.nth === undefined ? matches : matches.nth(locator.nth);
}

function locateByRole(page: Page, locator: Locator) {
  return page.getByRole(locator.role as AriaRole, { name: locator.name, exact: locator.exact ?? true });
}

function locateByCss(page: Page, locator: Locator) {
  if (!locator.css || locator.css.includes('>>')) throw Error('Use role and name or a CSS locator');
  return page.locator('css=' + locator.css);
}

export function locateByRef(page: Page, ref: string) {
  return page.locator('aria-ref=' + ref);
}

/** Position and size in viewport pixels, or null when the element is not rendered. */
export async function measureBox(element: PageElement): Promise<Box | null> {
  const box = await element.boundingBox({ timeout: 500 }).catch(() => null);
  return box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null;
}

/** Describes the element that would receive a click meant for this one ("div.fare-bar"), or null. */
export async function findCoveringElement(element: PageElement) {
  return element.evaluate(
    (node) => {
      node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const box = node.getBoundingClientRect();
      const centerX = box.x + box.width / 2;
      const centerY = box.y + box.height / 2;
      let topmost = document.elementFromPoint(centerX, centerY);
      while (topmost?.shadowRoot) {
        const inner = topmost.shadowRoot.elementFromPoint(centerX, centerY);
        if (!inner || inner === topmost) break;
        topmost = inner;
      }
      if (!topmost || node.contains(topmost)) return null;
      const classText = typeof topmost.className === 'string' ? topmost.className : topmost.getAttribute('class') || '';
      return topmost.tagName.toLowerCase() + '.' + classText;
    },
    undefined,
    { timeout: 700 },
  );
}

export function scrollsSideways(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
}
