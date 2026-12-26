import type { Frame, Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import { readAccessibleName } from './accessible-name.ts';
import type { PageActivity } from './page-activity.ts';
import { type PageActionContext, performAction } from './page-actions.ts';

type KeyPress = Extract<ReplayAction, { do: 'press' }>;

export interface KeyPresses {
  /** The controls that had focus on the way, in order. Page text, masked. */
  focusPath: string[];
  /** The control named in `until` when focus never got there. */
  missedControl: string | null;
  /** What a replay has to do to end at the same control. */
  recorded: ReplayAction;
}

/** Between presses. A page that always has a request open must not make one step last half a minute. */
const LONGEST_PAUSE_MS = 300;
const MAX_LISTED_NAME_LENGTH = 60;
/** They do what a click on the focused control does, also with a modifier. */
const ACTIVATING_KEY = /(?:^|\+)(?:Enter|NumpadEnter|Space| )$/;

export function isRepeatedKey(action: ReplayAction): action is KeyPress {
  return action.do === 'press' && ((action.times ?? 1) > 1 || !!action.until);
}

/**
 * Presses a key several times as separate steps would: the page gets to react after each press.
 * Stops when a press changes the address, because the rest was meant for the page before,
 * and at the control the action names in `until`.
 */
export async function pressRepeatedly(
  context: PageActionContext,
  action: KeyPress,
  activity: PageActivity,
  element?: PageElement,
): Promise<KeyPresses> {
  if (ACTIVATING_KEY.test(action.key))
    throw Error(`${action.key} activates controls, so it cannot be repeated. Press it once, or use double_click.`);

  const { page, mask } = context;
  const { times = 1, until } = action;
  const urlBefore = page.url();
  const focusPath: string[] = [];
  let reachedName: string | undefined;
  while (focusPath.length < times && page.url() === urlBefore && reachedName === undefined) {
    // Only the first press goes to the given element. The next ones go to whatever has focus then.
    await performAction(context, { do: 'press', key: action.key }, focusPath.length ? undefined : element);
    await activity.waitUntilSettled(LONGEST_PAUSE_MS);
    const { role, name } = await readFocus(page);
    const maskedName = mask.maskText(name);
    focusPath.push(role ? `${role} "${shorten(maskedName)}"` : 'the page');
    if (until && [name, maskedName].some((shown) => isSameName(shown, until))) reachedName = maskedName;
  }
  await activity.waitUntilSettled();
  const missedControl = reachedName === undefined ? (until ?? null) : null;
  return { focusPath, missedControl, recorded: toRecordedAction(action, focusPath.length, reachedName) };
}

/**
 * A replay must not go on from another control than the live run did. So `until` is only kept when it was reached,
 * and a replay then has to reach it too. Otherwise the same number of presses leads to the same place.
 */
function toRecordedAction(action: KeyPress, pressCount: number, reachedName: string | undefined): ReplayAction {
  if (!action.until) return action;
  if (reachedName !== undefined) return { ...action, until: reachedName };
  const { until: _missed, ...presses } = action;
  return { ...presses, times: pressCount };
}

/** The whole name: "Save" must not stop at "Discard, do not save". */
function isSameName(name: string, wanted: string) {
  const normalize = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
  return normalize(name) === normalize(wanted);
}

/** Only after masking: half a secret would not be recognized. */
function shorten(name: string) {
  return name.length > MAX_LISTED_NAME_LENGTH ? name.slice(0, MAX_LISTED_NAME_LENGTH - 1) + '…' : name;
}

// ---------- focus ----------

/** Role and name of the control that has focus, without its value. No role when it is the page itself. */
async function readFocus(page: Page) {
  const nothing = { role: '', name: '' };
  try {
    const focused = await findFocusedElement(await findFocusedFrame(page));
    if (!focused) return nothing;
    const { role, name } = await readAccessibleName(focused);
    return role ? { role, name } : await readPlainElement(focused);
  } catch {
    // The page can be on its way to another one.
    return nothing;
  }
}

async function findFocusedFrame(page: Page) {
  let frame = page.mainFrame();
  for (;;) {
    const focused = await frame.evaluateHandle(() => {
      let element = document.activeElement;
      while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      return element;
    });
    const innerFrame = await focused.asElement()?.contentFrame();
    if (!innerFrame) return frame;
    frame = innerFrame;
  }
}

/** In some lists and comboboxes focus stays where it is, and the control says which option is the active one. */
async function findFocusedElement(frame: Frame) {
  // The host of a shadow root counts as focused too, and comes before the control inside it.
  const focused = frame.locator(':focus').last();
  if (!(await focused.count())) return null;
  const activeId = await focused.getAttribute('aria-activedescendant');
  const activeOption = frame.locator(`[id=${JSON.stringify(activeId)}]`);
  return activeId && (await activeOption.count()) === 1 ? activeOption : focused;
}

/** An element that is no control by role, such as a clickable <div>: its text, unless that is somebody's input. */
function readPlainElement(element: PageElement) {
  return element.evaluate((node) => {
    const holdsInput =
      (node as HTMLElement).isContentEditable || !!node.querySelector('input,select,textarea,[contenteditable]');
    const text = holdsInput ? '' : (node.textContent ?? '');
    return { role: node.localName, name: text.trim().replace(/\s+/g, ' ') };
  });
}
