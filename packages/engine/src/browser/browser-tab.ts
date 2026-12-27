import type { Browser, Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import { assertUrlInScope } from '../safety/network-scope.ts';
import { SecretMask } from '../safety/secret-mask.ts';
import { type BrowserState, findTokens } from './browser-state.ts';
import { type ActivityListeners, type ActivityLogs, PageActivity } from './page-activity.ts';
import { assertActionAllowed, findActionElement, type PageActionContext, performAction } from './page-actions.ts';
import { isRepeatedKey, type KeyPresses, pressRepeatedly } from './repeated-key.ts';
import { ScopeGuard } from './scope-guard.ts';

const LARGEST_TOUCH_WIDTH = 768;

export interface OpenTabOptions extends ActivityListeners {
  targetUrl: string;
  viewport: { w: number; h: number };
  localOnly: boolean;
  instructions: string;
  /** Paths of the site that may not be loaded. */
  blockedPaths?: string[];
  saveBodies?: boolean;
  maskSecrets?: boolean;
  /** Starts signed in. Signing out is then refused: it would end the sign-in of every tester. */
  signInState?: BrowserState;
  /** Tokens to hide besides those of `signInState`. */
  secretTokens?: string[];
  /** Repeats recorded actions, so it waits longer for what is known to have been there. */
  isReplay?: boolean;
  /** A value is about to be typed into a password field, or is a card number. */
  onSecretTyped?: (secret: string) => void;
}

/** One isolated page with its own cookies, limited to the target site. */
export interface BrowserTab {
  page: Page;
  mask: SecretMask;
  /** Throws when `act` would refuse the action. */
  assertAllowed: (action: ReplayAction, element?: PageElement) => Promise<void>;
  logs: ActivityLogs;
  /**
   * Performs one action and waits for the page to settle. Pass the element when it is already known.
   * For a repeated key it returns where that led, otherwise null, and calls `afterEachPress` on the way.
   */
  act: (
    action: ReplayAction,
    knownElement?: PageElement,
    afterEachPress?: () => Promise<void>,
  ) => Promise<KeyPresses | null>;
  close: () => Promise<void>;
}

export async function openTab(browser: Browser, options: OpenTabOptions): Promise<BrowserTab> {
  const { targetUrl, localOnly, instructions } = options;
  const { origin } = await assertUrlInScope(targetUrl, localOnly);
  const context = await createContext(browser, options);
  const page = await context.newPage();

  const mask = new SecretMask(options.maskSecrets ?? true, options.onSecretTyped);
  const ownTokens = options.signInState ? findTokens(options.signInState) : [];
  for (const token of [...ownTokens, ...(options.secretTokens ?? [])]) mask.secretValues.add(token);
  const scopeGuard = new ScopeGuard(origin, localOnly, options.blockedPaths);
  await scopeGuard.install(context, page);
  const activity = new PageActivity(mask, options, options.saveBodies ?? false);
  activity.watch(page);

  const actionContext: PageActionContext = {
    page,
    mask,
    origin,
    localOnly,
    instructions,
    mayNotSignOut: !!options.signInState,
    isReplay: options.isReplay ?? false,
  };

  async function act(action: ReplayAction, knownElement?: PageElement, afterEachPress?: () => Promise<void>) {
    scopeGuard.blockedNavigation = '';
    const element = knownElement ?? (await findActionElement(page, action));
    await assertActionAllowed(actionContext, action, element);
    let keyPresses: KeyPresses | null = null;
    try {
      if (isRepeatedKey(action))
        keyPresses = await pressRepeatedly(actionContext, action, activity, element, afterEachPress);
      else {
        await performAction(actionContext, action, element);
        await activity.waitUntilSettled();
      }
    } catch (error) {
      scopeGuard.throwIfNavigationBlocked();
      throw error;
    }
    scopeGuard.throwIfNavigationBlocked();
    return keyPresses;
  }

  return {
    page,
    mask,
    logs: activity.logs,
    assertAllowed: (action, element) => assertActionAllowed(actionContext, action, element),
    act,
    close: () => context.close().catch(() => {}),
  };
}

async function createContext(browser: Browser, { viewport, signInState }: OpenTabOptions) {
  const context = await browser.newContext({
    viewport: { width: viewport.w, height: viewport.h },
    hasTouch: viewport.w <= LARGEST_TOUCH_WIDTH,
    serviceWorkers: 'block',
    acceptDownloads: false,
    storageState: signInState,
  });
  context.setDefaultTimeout(2000);
  context.setDefaultNavigationTimeout(9000);
  return context;
}
