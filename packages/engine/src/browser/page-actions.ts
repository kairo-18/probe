import { isDeepStrictEqual } from 'node:util';
import type { ElementHandle, Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import { learnTypedSecret } from '../safety/typed-secrets.ts';
import { isForbiddenDestructiveControl } from '../safety/destructive-controls.ts';
import { isSignOut } from '../safety/sign-out-controls.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';
import type { SecretMask } from '../safety/secret-mask.ts';
import { chooseOption } from './choose-option.ts';
import { locate } from './elements.ts';
import { isActivatingKey } from './activating-key.ts';
import { assertHasEarlierPage } from './tab-history.ts';

type SelectAction = Extract<ReplayAction, { do: 'select' }>;

export interface PageActionContext {
  page: Page;
  mask: SecretMask;
  origin: string;
  localOnly: boolean;
  /** The user's instructions: they decide which destructive controls may be used. */
  instructions: string;
  /** The page uses the saved sign-in, which other testers and later replays need. */
  mayNotSignOut: boolean;
  /** Repeats recorded actions, without anybody who could try again. */
  isReplay: boolean;
  /** The last one that worked. */
  previousAction?: ReplayAction;
}

/** Finds the element of a recorded action, falling back to CSS when its role and name no longer match. */
export async function findActionElement(page: Page, action: ReplayAction): Promise<PageElement | undefined> {
  if (!('target' in action) || !action.target) return undefined;
  const { role, css } = action.target;
  const element = locate(page, action.target);
  if (role && css && !(await element.count())) return locate(page, { css });
  return element;
}

/** Throws when the action would leave the target site or app, or use a destructive control. */
export async function assertActionAllowed(context: PageActionContext, action: ReplayAction, element?: PageElement) {
  if (action.do === 'goto') assertNotSignOut('', action.path, context);
  if (action.do === 'back') await assertHasEarlierPage(context.page);
  if (!element) {
    if (activatesFocusedElement(action)) assertControlAllowed(await readFocusedElementName(context.page), context);
    return;
  }
  if (['click', 'tap', 'dblclick', 'press'].includes(action.do)) {
    await assertClickAllowed(context, element);
  }
  const isList = action.do === 'select' && (await element.evaluate(isListOfOptions));
  // The text of a list is that of all its options. The one to choose is checked when it is known.
  if (!isList) assertControlAllowed(await readElementName(element), context);
}

type EvaluatedElement = { evaluate: <Result>(read: (node: Element) => Result) => Promise<Result> };

async function assertClickAllowed(context: PageActionContext, element: EvaluatedElement) {
  const { linkAround, linkInside } = await element.evaluate((node) => {
    const [first, ...others] = node.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea');
    // A click on the middle of the element most likely hits a link that is alone in it.
    const linkInside = !others.length && first instanceof HTMLAnchorElement ? first.href : '';
    return { linkAround: node.closest('a')?.href, linkInside };
  });
  assertNotSignOut('', linkAround || linkInside, context);
  if (linkAround) await assertUrlInScope(linkAround, context.localOnly, context.origin);
}

function isListOfOptions(node: Element) {
  const control = node instanceof HTMLLabelElement ? (node.control ?? node) : node;
  return control instanceof HTMLSelectElement || control.getAttribute('role') === 'listbox';
}

function activatesFocusedElement(action: ReplayAction) {
  return action.do === 'press' && isActivatingKey(action.key);
}

function assertControlAllowed(controlName: string, context: PageActionContext) {
  if (isForbiddenDestructiveControl(controlName, context.instructions)) throw Error('Destructive control blocked');
  assertNotSignOut(controlName, '', context);
}

function assertNotSignOut(controlName: string, address: string, { mayNotSignOut }: PageActionContext) {
  if (mayNotSignOut && isSignOut(controlName, address))
    throw Error('Signing out is blocked: every tester shares this sign-in. Continue with something else.');
}

function readFocusedElementName(page: Page) {
  return page.evaluate(
    () => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || '',
  );
}

function readElementName(element: EvaluatedElement) {
  return element.evaluate(
    (node) => node.getAttribute('aria-label') || node.textContent || node.getAttribute('value') || '',
  );
}

export async function performAction(context: PageActionContext, action: ReplayAction, element?: PageElement) {
  const { page } = context;
  switch (action.do) {
    case 'goto':
      await navigate(context, action.path);
      break;
    case 'reload':
      await page.reload();
      break;
    case 'forward':
      await page.goForward();
      break;
    case 'back':
      await page.goBack();
      break;
    case 'click':
      await element!.click();
      break;
    case 'tap':
      await element!.tap();
      break;
    case 'dblclick':
      await element!.dblclick();
      break;
    case 'fill':
      await fillField(context, element!, action.value);
      break;
    case 'press':
      await (element ? element.press(action.key) : page.keyboard.press(action.key));
      break;
    case 'select':
      await selectOption(context, action, element!);
      break;
    case 'waitFor':
      await page.getByText(action.text).first().waitFor({ state: 'visible' });
      break;
    case 'scrollTo':
      await element!.scrollIntoViewIfNeeded();
      break;
  }
  context.previousAction = action;
}

async function navigate({ page, origin, localOnly }: PageActionContext, path: string) {
  const destination = await assertUrlInScope(new URL(path, origin).href, localOnly, origin);
  await page.goto(destination.href, { waitUntil: 'domcontentloaded' });
}

async function selectOption(context: PageActionContext, action: SelectAction, element: PageElement) {
  const { mask, isReplay, previousAction } = context;
  const { target, value } = action;
  const wasClicked = previousAction?.do === 'click' && isDeepStrictEqual(previousAction.target, target);
  await chooseOption({
    element,
    target,
    option: value,
    isReplay,
    mayBeOpening: isReplay && wasClicked,
    assertAllowed: async (label, optionElement?: ElementHandle<Element>) => {
      assertControlAllowed(label, context);
      if (!optionElement) return;
      // Choosing from a custom list clicks the option, which can be a link too.
      await assertClickAllowed(context, optionElement);
      assertControlAllowed(await readElementName(optionElement), context);
    },
    maskText: (text) => mask.maskText(text),
  });
}

async function fillField({ mask }: PageActionContext, element: PageElement, value: string) {
  await learnTypedSecret(mask, element, value);
  await element.fill(value);
}
