import type { Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import { isSecretCardNumber } from '../safety/card-numbers.ts';
import { isForbiddenDestructiveControl } from '../safety/destructive-controls.ts';
import { isSignOut } from '../safety/sign-out-controls.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';
import type { SecretMask } from '../safety/secret-mask.ts';
import { locate } from './elements.ts';
import { isActivatingKey } from './activating-key.ts';

export interface PageActionContext {
  page: Page;
  mask: SecretMask;
  origin: string;
  localOnly: boolean;
  /** The user's instructions: they decide which destructive controls may be used. */
  instructions: string;
  /** The page uses the saved sign-in, which other testers and later replays need. */
  mayNotSignOut: boolean;
}

/** Finds the element of a recorded action, falling back to CSS when its role and name no longer match. */
export async function findActionElement(page: Page, action: ReplayAction): Promise<PageElement | undefined> {
  if (!('target' in action) || !action.target) return undefined;
  const { role, css } = action.target;
  const element = locate(page, action.target);
  if (role && css && !(await element.count())) return locate(page, { css });
  return element;
}

/** Throws when the action would leave the target site or use a destructive control. */
export async function assertActionAllowed(context: PageActionContext, action: ReplayAction, element?: PageElement) {
  if (action.do === 'goto') assertNotSignOut('', action.path, context);
  if (!element) {
    if (activatesFocusedElement(action)) assertControlAllowed(await readFocusedElementName(context.page), context);
    return;
  }
  if (['click', 'tap', 'dblclick', 'press'].includes(action.do)) {
    const linkAddress = await element.evaluate((node) => node.closest('a')?.href);
    if (linkAddress) assertNotSignOut('', linkAddress, context);
    if (linkAddress) await assertUrlInScope(linkAddress, context.localOnly, context.origin);
  }
  assertControlAllowed(await readElementName(element), context);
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

function readElementName(element: PageElement) {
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
      await selectByValueOrLabel(element!, action.value);
      break;
    case 'waitFor':
      await page.getByText(action.text).first().waitFor({ state: 'visible' });
      break;
    case 'scrollTo':
      await element!.scrollIntoViewIfNeeded();
      break;
  }
}

async function navigate({ page, origin, localOnly }: PageActionContext, path: string) {
  const destination = await assertUrlInScope(new URL(path, origin).href, localOnly, origin);
  await page.goto(destination.href, { waitUntil: 'domcontentloaded' });
}

async function fillField({ mask }: PageActionContext, element: PageElement, value: string) {
  const isPasswordField = await element.evaluate((node) => node.matches('input[type=password]'));
  if (isPasswordField || isSecretCardNumber(value)) mask.addSecret(value);
  await element.fill(value);
}

async function selectByValueOrLabel(element: PageElement, option: string) {
  await element.selectOption(option, { timeout: 500 }).catch(() => element.selectOption({ label: option }));
}
