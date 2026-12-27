import type { Page } from 'playwright-core';
import type { BugCheck } from '@probe/contract';
import { isCheckTrue } from './bug-checks.ts';
import { locate } from './elements.ts';
import type { ActivityLogs } from './page-activity.ts';

const MAX_CANDIDATES = 40;

/**
 * Testers often describe an element that is not the only one of its kind, such as "the cell with $0.00". A check like
 * that points at nothing in a replay. Here it gets the position of the first element for which it holds, which makes it
 * stricter. A check that holds for none of them stays as it is, and is refused as false.
 */
export async function pinAmbiguousChecks(page: Page, checks: BugCheck[], logs: ActivityLogs) {
  const pinned: BugCheck[] = [];
  for (const check of checks) pinned.push(await pinCheck(page, check, logs));
  return pinned;
}

async function pinCheck(page: Page, check: BugCheck, logs: ActivityLogs): Promise<BugCheck> {
  const isAboutOneElement =
    check.type === 'elementText' || check.type === 'elementState' || check.type === 'elementCovered';
  if (!isAboutOneElement || check.target.nth !== undefined) return check;
  const count = await locate(page, check.target)
    .count()
    .catch(() => 0);
  if (count < 2) return check;
  for (let nth = 0; nth < Math.min(count, MAX_CANDIDATES); nth++) {
    const candidate = { ...check, target: { ...check.target, nth } };
    if (await isCheckTrue(page, candidate, logs)) return candidate;
  }
  return check;
}
