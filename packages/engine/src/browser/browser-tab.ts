import type { Browser, Locator as PageElement, Page } from 'playwright-core';
import type { ReplayAction } from '@probe/contract';
import { assertUrlInScope } from '../safety/network-scope.ts';
import { SecretMask } from '../safety/secret-mask.ts';
import { type ActivityListeners, type ActivityLogs, PageActivity } from './page-activity.ts';
import { assertActionAllowed, findActionElement, type PageActionContext, performAction } from './page-actions.ts';
import { ScopeGuard } from './scope-guard.ts';

const LARGEST_TOUCH_WIDTH = 768;

export interface OpenTabOptions extends ActivityListeners {
  targetUrl: string;
  viewport: { w: number; h: number };
  localOnly: boolean;
  instructions: string;
  saveBodies?: boolean;
  maskSecrets?: boolean;
  /** A value is about to be typed into a password field, or is a card number. */
  onSecretTyped?: (secret: string) => void;
}

/** One isolated page with its own cookies, limited to the target site. */
export interface BrowserTab {
  page: Page;
  mask: SecretMask;
  logs: ActivityLogs;
  /** Performs one action and waits for the page to settle. Pass the element when it is already known. */
  act: (action: ReplayAction, knownElement?: PageElement) => Promise<void>;
  close: () => Promise<void>;
}

export async function openTab(browser: Browser, options: OpenTabOptions): Promise<BrowserTab> {
  const { targetUrl, localOnly, instructions } = options;
  const { origin } = await assertUrlInScope(targetUrl, localOnly);
  const context = await createContext(browser, options.viewport);
  const page = await context.newPage();

  const mask = new SecretMask(options.maskSecrets ?? true, options.onSecretTyped);
  const scopeGuard = new ScopeGuard(origin, localOnly);
  await scopeGuard.install(context, page);
  const activity = new PageActivity(mask, options, options.saveBodies ?? false);
  activity.watch(page);

  const actionContext: PageActionContext = { page, mask, origin, localOnly, instructions };

  async function act(action: ReplayAction, knownElement?: PageElement) {
    scopeGuard.blockedNavigation = '';
    const element = knownElement ?? (await findActionElement(page, action));
    await assertActionAllowed(actionContext, action, element);
    try {
      await performAction(actionContext, action, element);
      await activity.waitUntilSettled();
    } catch (error) {
      scopeGuard.throwIfNavigationBlocked();
      throw error;
    }
    scopeGuard.throwIfNavigationBlocked();
  }

  return { page, mask, logs: activity.logs, act, close: () => context.close().catch(() => {}) };
}

async function createContext(browser: Browser, viewport: { w: number; h: number }) {
  const context = await browser.newContext({
    viewport: { width: viewport.w, height: viewport.h },
    hasTouch: viewport.w <= LARGEST_TOUCH_WIDTH,
    serviceWorkers: 'block',
    acceptDownloads: false,
  });
  context.setDefaultTimeout(2000);
  context.setDefaultNavigationTimeout(9000);
  return context;
}
