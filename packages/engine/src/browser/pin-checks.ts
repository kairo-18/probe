import type { Page } from 'playwright-core';
import type { BugCheck } from '@probe/contract';
import { isCheckTrue } from './bug-checks.ts';
import { locate } from './elements.ts';
import type { ActivityLogs } from './page-activity.ts';

const MAX_CANDIDATES = 40;

/**
 * Whether an element is covered can only be told of one element. When several fit the description, the check gets the
 * position of the first one that is covered. When none is, it stays as it is and is refused as false. Checks on texts
 * and states need no position: they hold when any of the elements fits.
 */
export async function pinAmbiguousChecks(page: Page, checks: BugCheck[], logs: ActivityLogs) {
  const pinned: BugCheck[] = [];
  for (const check of checks) pinned.push(await pinCheck(page, check, logs));
  return pinned;
}

async function pinCheck(page: Page, check: BugCheck, logs: ActivityLogs): Promise<BugCheck> {
  if (check.type !== 'elementCovered' || check.target.nth !== undefined) return check;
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
