import type { Browser, Locator as PageElement, Page } from 'playwright-core';
import type { Locator, ReplayAction } from '@probe/contract';
import { assertUrlInScope, isPrivateAddress, resolveScopedUrl } from '../safety/network-scope.ts';
import { pagePath, routeKey } from '../exploration/page-identity.ts';
import { locate } from './elements.ts';
import { SecretMask } from '../safety/secret-mask.ts';
import { type BrowserState, findTokens } from './browser-state.ts';
import { type ActivityListeners, type ActivityLogs, PageActivity } from './page-activity.ts';
import { assertActionAllowed, findActionElement, type PageActionContext, performAction } from './page-actions.ts';
import { isRepeatedKey, type KeyPresses, pressRepeatedly } from './repeated-key.ts';
import { ScopeGuard } from './scope-guard.ts';

const LARGEST_TOUCH_WIDTH = 768;
const ACTION_TIMEOUT_MS = 2000;
const LEGACY_REPLAY_TIMEOUT_MS = 5000;
const MAX_REPLAY_TIMEOUT_MS = 8000;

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
  /** Blocks destructive paths on every navigation, redirect hop, and subrequest. */
  blockDestructive?: boolean;
  /** A value is about to be typed into a password field, or is a card number. */
  onSecretTyped?: (secret: string) => void;
}

/** Opens the app under test, a site or a desktop app, for one tester or one replay. */
export type OpenTarget = (options: OpenTabOptions) => Promise<BrowserTab>;

/** One isolated page with its own cookies, limited to the target site. Or a desktop app with its own profile. */
export interface BrowserTab {
  /** Of a desktop app: the window in front. It changes when the app is started again or opens a window. */
  readonly page: Page;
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
  /** The app does work that nothing announces, so a replay gives the result of the last action time to show. */
  isSlowToReact?: boolean;
}

export async function openTab(browser: Browser, options: OpenTabOptions): Promise<BrowserTab> {
  const { targetUrl, localOnly, instructions } = options;
  const { url: target, addresses } = await resolveScopedUrl(targetUrl, localOnly);
  const { origin } = target;
  const blockPrivate = !localOnly && addresses.length > 0 && addresses.every((address) => !isPrivateAddress(address));
  const context = await createContext(browser, options);
  const page = await context.newPage();

  const mask = new SecretMask(options.maskSecrets ?? true, options.onSecretTyped);
  const ownTokens = options.signInState ? findTokens(options.signInState) : [];
  for (const token of [...ownTokens, ...(options.secretTokens ?? [])]) mask.secretValues.add(token);
  const scopeGuard = new ScopeGuard(origin, localOnly, options.blockedPaths, blockPrivate, options.blockDestructive);
  await scopeGuard.install(context, page);
  const activity = new PageActivity(mask, options, options.saveBodies ?? false);
  activity.watch(page);

  const actionContext: PageActionContext = {
    page,
    mask,
    open: async (path) => {
      const destination = await assertUrlInScope(new URL(path, origin).href, localOnly, origin);
      await page.goto(destination.href, { waitUntil: 'domcontentloaded' });
    },
    assertLinkAllowed: async (url) => {
      await assertUrlInScope(url, localOnly, origin);
    },
    instructions,
    mayNotSignOut: !!options.signInState,
    isReplay: options.isReplay ?? false,
  };

  return {
    page,
    mask,
    logs: activity.logs,
    assertAllowed: (action, element) => assertActionAllowed(actionContext, action, element),
    act: async (action, knownElement, afterEachPress) => {
      if (options.isReplay && 'target' in action && action.target) {
        // Leave room for Playwright's next hit test after a transient cover clears, without delaying a ready click.
        const gap = action.readyWithinMs ?? LEGACY_REPLAY_TIMEOUT_MS;
        const margin = action.do === 'click' && gap > ACTION_TIMEOUT_MS ? 1200 : 0;
        const timeout = Math.max(ACTION_TIMEOUT_MS, Math.min(MAX_REPLAY_TIMEOUT_MS, gap + margin));
        const deadline = Date.now() + timeout;
        const element = await replayControl(page, action.target, action.fromRoute, deadline);
        page.setDefaultTimeout(Math.max(1, deadline - Date.now()));
        try {
          return await actAndSettle({ context: actionContext, activity, scopeGuard }, action, element, afterEachPress);
        } finally {
          page.setDefaultTimeout(ACTION_TIMEOUT_MS);
        }
      }
      const element = knownElement ?? (await findActionElement(page, action));
      return actAndSettle({ context: actionContext, activity, scopeGuard }, action, element, afterEachPress);
    },
    close: () => context.close().catch(() => {}),
  };
}

/** No action was dispatched. An earlier setup step may be missing from this reproduction. */
export class MissingReplayControl extends Error {}

/** Wait for the recorded route and control, never dispatch a second action after a timeout. */
async function replayControl(page: Page, target: Locator, route: string | undefined, deadline: number) {
  if (route && routeKey(pagePath(page.url())) !== route)
    await page.waitForURL((url) => routeKey(pagePath(url.href)) === route, {
      timeout: Math.max(1, deadline - Date.now()),
      waitUntil: 'commit',
    });
  const named = locate(page, target);
  let count = await named.count();
  if (!count) {
    try {
      await named.first().waitFor({ state: 'attached', timeout: Math.max(1, deadline - Date.now()) });
      count = await named.count();
    } catch (error) {
      throw new MissingReplayControl('Expected control missing', { cause: error });
    }
  }
  // A stale CSS path alone may now point at a different action. Only use it to narrow exact matches.
  if (
    target.role &&
    target.name &&
    target.css &&
    !target.css.includes(':nth-') &&
    target.nth === undefined &&
    count > 1
  )
    return named.and(locate(page, { css: target.css }));
  return named;
}

export interface TabParts {
  context: PageActionContext;
  activity: PageActivity;
  scopeGuard: Pick<ScopeGuard, 'blockedNavigation' | 'throwIfNavigationBlocked'>;
}

/** Performs one allowed action and lets the page react. */
export async function actAndSettle(
  { context, activity, scopeGuard }: TabParts,
  action: ReplayAction,
  element?: PageElement,
  afterEachPress?: () => Promise<void>,
) {
  scopeGuard.blockedNavigation = '';
  await assertActionAllowed(context, action, element);
  let keyPresses: KeyPresses | null = null;
  try {
    if (isRepeatedKey(action)) keyPresses = await pressRepeatedly(context, action, activity, element, afterEachPress);
    else {
      await performAction(context, action, element);
      await activity.waitUntilSettled();
    }
  } catch (error) {
    scopeGuard.throwIfNavigationBlocked();
    throw error;
  }
  scopeGuard.throwIfNavigationBlocked();
  return keyPresses;
}

async function createContext(browser: Browser, { viewport, signInState }: OpenTabOptions) {
  const context = await browser.newContext({
    viewport: { width: viewport.w, height: viewport.h },
    hasTouch: viewport.w <= LARGEST_TOUCH_WIDTH,
    serviceWorkers: 'block',
    acceptDownloads: false,
    storageState: signInState,
  });
  context.setDefaultTimeout(ACTION_TIMEOUT_MS);
  context.setDefaultNavigationTimeout(9000);
  return context;
}
