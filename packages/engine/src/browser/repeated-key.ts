import type { Frame, Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import { readAccessibleName } from './accessible-name.ts';
import { isActivatingKey } from './activating-key.ts';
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
/** Unlike a control, an element without a role is only named by its text, which can be the name of a control inside. */
const CONTROLS =
  'a[href],button,summary,input,select,textarea,slot,[contenteditable],[tabindex],[role=button],[role=link]';

export function isRepeatedKey(action: ReplayAction): action is KeyPress {
  return action.do === 'press' && ((action.times ?? 1) > 1 || !!action.until);
}

/**
 * Presses a key several times as separate steps would: the page gets to react after each press.
 * Stops when a press changes the address, because the rest was meant for the page before,
 * and at the control the action names in `until`.
 * `afterEachPress` lets a replay look at the page as often as it would between single presses.
 */
export async function pressRepeatedly(
  context: PageActionContext,
  action: KeyPress,
  activity: PageActivity,
  element?: PageElement,
  afterEachPress?: () => Promise<void>,
): Promise<KeyPresses> {
  if (isActivatingKey(action.key))
    throw Error(`${action.key} activates controls, so it cannot be repeated. Press it once, or use double_click.`);

  const { page, mask } = context;
  const { times = 1, until } = action;
  const urlBefore = page.url();
  const focusPath: string[] = [];
  let reachedName: string | undefined;
  let isNameMasked = false;
  while (focusPath.length < times && page.url() === urlBefore && reachedName === undefined) {
    // Only the first press goes to the given element. The next ones go to whatever has focus then.
    await performAction(context, { do: 'press', key: action.key }, focusPath.length ? undefined : element);
    await activity.waitUntilSettled(LONGEST_PAUSE_MS);
    await afterEachPress?.();
    const { role, name } = await readFocus(page);
    const maskedName = mask.maskText(name);
    focusPath.push(role ? `${role} "${shorten(maskedName)}"` : 'the page');
    if (until && [name, maskedName].some((shown) => isSameName(shown, until))) reachedName = maskedName;
    isNameMasked = name !== maskedName;
  }
  await activity.waitUntilSettled();
  const missedControl = reachedName === undefined ? (until ?? null) : null;
  return {
    focusPath,
    missedControl,
    recorded: toRecordedAction(action, focusPath.length, isNameMasked ? undefined : reachedName),
  };
}

/**
 * A replay must not go on from another control than the live run did. So `until` is only kept when it was reached,
 * and a replay then has to reach it too. Otherwise the same number of presses leads to the same place.
 * A masked name is not kept either: a replay that has not typed the secret would not recognize it.
 */
function toRecordedAction(action: KeyPress, pressCount: number, nameToReach: string | undefined): ReplayAction {
  if (!action.until) return action;
  if (nameToReach !== undefined) return { ...action, until: nameToReach };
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
    const frame = await findFocusedFrame(page);
    const focused = await findFocusedElement(frame);
    if (!focused) return nothing;
    const shown = await readAccessibleName(focused);
    return (await hasOwnRole(frame, focused, shown)) ? shown : await readPlainElement(focused);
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
    await focused.dispose().catch(() => {});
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
  if (!activeId) return focused;
  // Copies of a web component use the same ids, each in its own shadow root.
  const sameIds = frame.locator(`[id=${JSON.stringify(activeId)}]`);
  const handle = await focused.elementHandle();
  try {
    const index = await sameIds.evaluateAll(
      (nodes, control) => nodes.findIndex((node) => node.getRootNode() === control?.getRootNode()),
      handle,
    );
    return index < 0 ? focused : sameIds.nth(index);
  } finally {
    await handle?.dispose().catch(() => {});
  }
}

type Role = Parameters<Frame['getByRole']>[0];

/** The snapshot leaves out an element without a role and starts with what is inside it. */
async function hasOwnRole(frame: Frame, element: PageElement, { role, name }: { role: string; name: string }) {
  if (!role) return false;
  const named = name ? { name, exact: true } : {};
  return (await element.and(frame.getByRole(role as Role, { ...named, includeHidden: true })).count()) > 0;
}

/**
 * An element that is no control by role, such as a clickable <div>: its text as the page snapshot shows it.
 * No name when it holds a control, because the text may be the name of that one, or what somebody typed.
 */
async function readPlainElement(element: PageElement) {
  const { tag, text, hasControls } = await element.evaluate(
    (node, controls) => ({
      tag: node.localName,
      text: (node as HTMLElement).innerText ?? '',
      hasControls: (node as HTMLElement).isContentEditable || !!node.querySelector(controls),
    }),
    CONTROLS,
  );
  if (hasControls) return { role: tag, name: '' };
  const name = (await readPlainText(element)) ?? text;
  return { role: tag, name: name.trim().replace(/\s+/g, ' ') };
}

/** Null when the snapshot shows more than text, such as a heading. */
async function readPlainText(element: PageElement) {
  const [, text] = /^- text: (.*)$/.exec(await element.ariaSnapshot({ timeout: 500 })) ?? [];
  if (!text) return null;
  return text.startsWith('"') ? (JSON.parse(text) as string) : text;
}
