import { isDeepStrictEqual } from 'node:util';
import type { ElementHandle, Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import { learnTypedSecret } from '../safety/typed-secrets.ts';
import { isForbiddenDestructiveControl } from '../safety/destructive-controls.ts';
import { isSignOut } from '../safety/sign-out-controls.ts';
import type { SecretMask } from '../safety/secret-mask.ts';
import { chooseOption } from './choose-option.ts';
import { locate } from './elements.ts';
import { isActivatingKey } from './activating-key.ts';
import { assertHasEarlierPage } from './tab-history.ts';

type SelectAction = Extract<ReplayAction, { do: 'select' }>;

export interface PageActionContext {
  page: Page;
  mask: SecretMask;
  /** Loads a path of the app under test. */
  open: (path: string) => Promise<void>;
  /** Throws when the link leads away from the app under test. */
  assertLinkAllowed: (url: string) => Promise<void>;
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
    if (activatesFocusedElement(action)) await assertFocusedAllowed(context);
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
  const { linkAround, linkInside, formAction, submitName } = await element.evaluate((node) => {
    const readHref = (anchor: Element | null) => {
      if (!anchor) return '';
      const raw = (anchor as HTMLAnchorElement).href as unknown;
      return typeof raw === 'string' ? raw : anchor.getAttribute('href') || anchor.getAttribute('xlink:href') || '';
    };
    const [first, ...others] = node.querySelectorAll('a[href],a[xlink\\:href],button,input,select,textarea');
    // A click on the middle of the element most likely hits a link that is alone in it.
    const linkInside = !others.length && first?.localName.toLowerCase() === 'a' ? readHref(first) : '';
    const linkAround = readHref(node.closest('a'));
    const form = node.closest('form');
    const isSubmit =
      node instanceof HTMLButtonElement
        ? node.type === 'submit'
        : node instanceof HTMLInputElement && (node.type === 'submit' || node.type === 'image');
    const formAction = isSubmit && form ? form.getAttribute('action') || '' : '';
    return { linkAround, linkInside, formAction, submitName: '' };
  });
  assertNotSignOut(submitName, linkAround || linkInside || formAction, context);
  if (linkAround) await context.assertLinkAllowed(linkAround);
}

async function assertFocusedAllowed(context: PageActionContext) {
  const info = await readFocusedElementInfo(context.page);
  assertControlAllowed(info.name, context);
  if (info.submitName) assertControlAllowed(info.submitName, context);
  assertNotSignOut('', info.link || info.formAction, context);
  if (info.link) await context.assertLinkAllowed(info.link);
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

async function readFocusedElementInfo(page: Page) {
  let frame = page.mainFrame();
  for (;;) {
    const handle = await frame.evaluateHandle(() => {
      let current = document.activeElement;
      while (current?.shadowRoot?.activeElement) current = current.shadowRoot.activeElement;
      return current;
    });
    const inner = await handle.asElement()?.contentFrame();
    await handle.dispose();
    if (!inner) break;
    frame = inner;
  }
  return frame.evaluate(() => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (!active) return { name: '', link: '', formAction: '', submitName: '' };
    const labelOf = (node: Element) => {
      const labelledBy = node.getAttribute('aria-labelledby');
      const byText = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map((id) => (node.getRootNode() as Document | ShadowRoot).getElementById(id)?.textContent || '')
            .join(' ')
            .trim()
        : '';
      const imgAlt = node.querySelector('img[alt]')?.getAttribute('alt') || '';
      return (
        node.getAttribute('aria-label') ||
        byText ||
        node.textContent?.trim() ||
        node.getAttribute('value') ||
        node.getAttribute('title') ||
        imgAlt
      );
    };
    const anchor = active.closest('a');
    const rawHref = anchor?.href as unknown;
    const link = typeof rawHref === 'string' ? rawHref : anchor?.getAttribute('href') || '';
    const form = active.closest('form');
    const defaultSubmit =
      active instanceof HTMLInputElement && active.type !== 'button'
        ? form?.querySelector('button[type=submit],button:not([type]),input[type=submit]')
        : null;
    return {
      name: labelOf(active),
      link,
      formAction: form?.getAttribute('action') || '',
      submitName: defaultSubmit ? labelOf(defaultSubmit) : '',
    };
  });
}

function readElementName(element: EvaluatedElement) {
  return element.evaluate((node) => {
    const labelledBy = node.getAttribute('aria-labelledby');
    const byText = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => (node.getRootNode() as Document | ShadowRoot).getElementById(id)?.textContent || '')
          .join(' ')
          .trim()
      : '';
    const imgAlt = node.querySelector('img[alt]')?.getAttribute('alt') || '';
    return (
      node.getAttribute('aria-label') ||
      byText ||
      node.textContent?.trim() ||
      node.getAttribute('value') ||
      node.getAttribute('title') ||
      imgAlt
    );
  });
}

export async function performAction(context: PageActionContext, action: ReplayAction, element?: PageElement) {
  const { page } = context;
  switch (action.do) {
    case 'goto':
      await context.open(action.path);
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
