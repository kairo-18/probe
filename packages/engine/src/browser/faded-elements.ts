import type { Page } from 'playwright-core';
import type { BugCheck } from '@probe/contract';
import { locate } from './elements.ts';

const MAX_FADED_OPACITY = 0.3;

/**
 * The first check that calls something visible although the page shows it faded, as apps do with what is filtered out
 * or not available. The page text that testers read does not tell that.
 */
export async function findFadedCheck(page: Page, checks: BugCheck[]) {
  for (const check of checks) {
    if (check.type !== 'elementState' || check.state !== 'visible') continue;
    const elements = locate(page, check.target).filter({ visible: true });
    const opacities = await elements.evaluateAll((nodes) =>
      nodes.map((node) => {
        let opacity = 1;
        for (let current: Element | null = node; current; current = current.parentElement)
          opacity *= Number(getComputedStyle(current).opacity);
        return opacity;
      }),
    );
    if (opacities.length && opacities.every((opacity) => opacity <= MAX_FADED_OPACITY)) return check;
  }
  return null;
}
