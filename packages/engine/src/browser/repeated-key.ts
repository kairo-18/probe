import type { Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import type { PageActivity } from './page-activity.ts';
import { type PageActionContext, performAction } from './page-actions.ts';

type RepeatedKey = Extract<ReplayAction, { do: 'press' }> & { times: number };

/** Between presses. A page that always has a request open must not make one step last half a minute. */
const LONGEST_PAUSE_MS = 300;
const MAX_NAME_LENGTH = 60;
/** They do what a click on the focused control does, also with a modifier. */
const ACTIVATING_KEY = /(?:^|\+)(?:Enter|NumpadEnter|Space| )$/;

export function isRepeatedKey(action: ReplayAction): action is RepeatedKey {
  return action.do === 'press' && (action.times ?? 1) > 1;
}

/**
 * Presses a key several times as separate steps would: the page gets to react after each press.
 * Stops when a press changes the address, because the rest was meant for the page before,
 * and at the control the action names in `until`.
 */
export async function pressRepeatedly(
  context: PageActionContext,
  action: RepeatedKey,
  activity: PageActivity,
  element?: PageElement,
) {
  if (ACTIVATING_KEY.test(action.key))
    throw Error(`${action.key} activates controls, so it cannot be repeated. Press it once, or use double_click.`);

  const { page } = context;
  const urlBefore = page.url();
  const focusPath: string[] = [];
  for (let press = 0; press < action.times && page.url() === urlBefore; press++) {
    // Only the first press goes to the given element. The next ones go to whatever has focus then.
    await performAction(context, { do: 'press', key: action.key }, press === 0 ? element : undefined);
    await activity.waitUntilSettled(LONGEST_PAUSE_MS);
    const focused = await describeFocus(page);
    focusPath.push(focused);
    if (action.until && focused.toLowerCase().includes(action.until.trim().toLowerCase())) break;
  }
  await activity.waitUntilSettled();
  return focusPath;
}

/** 'button "Find sailings"', or "the page" when no control has focus. */
function describeFocus(page: Page) {
  const readName = (maxLength: number) => {
    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
    if (!focused || focused === document.body || focused === document.documentElement) return 'the page';
    const label = (focused as HTMLInputElement).labels?.[0]?.textContent;
    const text = focused instanceof HTMLSelectElement ? '' : focused.textContent;
    const name = focused.getAttribute('aria-label') || label || text || focused.getAttribute('placeholder') || '';
    const role = focused.getAttribute('role') || { A: 'link', INPUT: 'field' }[focused.tagName];
    return `${role ?? focused.localName} "${name.trim().replace(/\s+/g, ' ').slice(0, maxLength)}"`;
  };
  // The page can be on its way to another one.
  return page.evaluate(readName, MAX_NAME_LENGTH).catch(() => 'the page');
}
