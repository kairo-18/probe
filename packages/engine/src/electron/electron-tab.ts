import type { Locator as PageElement, Page } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ReplayAction } from '@probe/contract';
import { actAndSettle, type BrowserTab, type OpenTabOptions } from '../browser/browser-tab.ts';
import { type ActivityLogs, PageActivity } from '../browser/page-activity.ts';
import { assertActionAllowed, findActionElement, type PageActionContext } from '../browser/page-actions.ts';
import { SecretMask } from '../safety/secret-mask.ts';
import { AppScope } from './app-scope.ts';
import { AppWindows } from './app-windows.ts';
import type { MainProcessNote } from './main-process.ts';
import { RunningApp } from './running-app.ts';

/** In a replay, what the tester used is known to have been there, but the app may need as long as it did then. */
const REPLAY_TIMEOUT_MS = 20_000;
const REPLAY_WAIT_MS = 5000;
const ACTION_TIMEOUT_MS = 2000;
/** From a click to the window it opens: the main process has to hear of it first. */
const WINDOW_DELAY_MS = 150;
const CLIPBOARD_KEYS = /^(?=.*(?:Meta|ControlOrMeta)\+).*\+[cxv]$/i;
const OPENS_WINDOWS: ReplayAction['do'][] = ['click', 'dblclick', 'press'];

export type StartApp = (onNote: (note: MainProcessNote) => void) => Promise<RunningApp>;

/** One copy of the app and everything that watches it. Replaced as a whole when the app starts again. */
interface AppCopy {
  app: RunningApp;
  windows: AppWindows;
  activity: PageActivity;
  scope: AppScope;
  watched: WeakSet<Page>;
}

/** A desktop app for one tester or replay. `open` starts it again with an empty profile, so each sequence stands alone. */
export class ElectronTab implements BrowserTab {
  readonly mask: SecretMask;
  readonly logs: ActivityLogs = { network: [], console: [] };
  readonly isSlowToReact = true;
  page!: Page;
  private readonly options: OpenTabOptions;
  private readonly startApp: StartApp;
  private readonly context: PageActionContext;
  private copy!: AppCopy;
  /** Nothing was done with this copy yet, so it can serve the first `open`. */
  private isUntouched = true;
  private isClosed = false;
  /** Copies that are on their way out. */
  private readonly stopping = new Set<Promise<void>>();
  /** In-flight startCopy call, if any. */
  private startingCopy?: Promise<void>;

  private constructor(startApp: StartApp, options: OpenTabOptions) {
    this.startApp = startApp;
    this.options = options;
    this.mask = new SecretMask(options.maskSecrets ?? true, options.onSecretTyped);
    this.context = {
      page: this.page,
      mask: this.mask,
      open: () => this.openAgain(),
      // Links to other places are stopped when the app follows them, see AppScope.
      assertLinkAllowed: async () => {},
      instructions: options.instructions,
      mayNotSignOut: false,
      isReplay: options.isReplay ?? false,
    };
  }

  static async open(startApp: StartApp, options: OpenTabOptions) {
    const tab = new ElectronTab(startApp, options);
    await tab.startCopy();
    return tab;
  }

  assertAllowed = async (action: ReplayAction, element?: PageElement) => {
    assertClipboardUntouched(action);
    await assertActionAllowed(this.context, action, element);
  };

  act = async (action: ReplayAction, knownElement?: PageElement, afterEachPress?: () => Promise<void>) => {
    assertClipboardUntouched(action);
    if (action.do !== 'goto') this.isUntouched = false;
    if (action.do === 'waitFor' && this.context.isReplay) return this.waitInReplay(action.text);
    const element = knownElement ?? (await this.findElement(action));
    try {
      const { activity, scope } = this.copy;
      const parts = { context: this.context, activity, scopeGuard: scope };
      return await actAndSettle(parts, action, element, afterEachPress);
    } finally {
      if (OPENS_WINDOWS.includes(action.do)) await sleep(WINDOW_DELAY_MS);
      await this.followWindows();
    }
  };

  close = async () => {
    this.isClosed = true;
    await this.startingCopy?.catch(() => {});
    if (this.copy) this.retire(this.copy);
    await Promise.all(this.stopping);
  };

  /** A wait does nothing to the app. A passing message may be over before the replay gets to look for it. */
  private async waitInReplay(text: string) {
    const expected = this.page.getByText(text).first();
    await expected.waitFor({ state: 'visible', timeout: REPLAY_WAIT_MS }).catch(() => {});
    return null;
  }

  /** A replay is faster than the tester was: waits for the element before it looks for one that only stands there. */
  private async findElement(action: ReplayAction) {
    const element = await findActionElement(this.page, action);
    if (!element || !this.context.isReplay || !('target' in action) || !action.target?.role) return element;
    if (await element.count()) return element;
    const { css: _css, ...named } = action.target;
    const expected = await findActionElement(this.page, { ...action, target: named });
    await expected!
      .first()
      .waitFor({ state: 'attached', timeout: REPLAY_TIMEOUT_MS / 2 })
      .catch(() => {});
    return findActionElement(this.page, action);
  }

  // ---------- copies of the app ----------

  private async openAgain() {
    if (!this.isUntouched) await this.startCopy();
  }

  /** The recording shows the old copy until the new one is ready. */
  private startCopy() {
    const run = this.launchNextCopy().finally(() => {
      if (this.startingCopy === run) this.startingCopy = undefined;
    });
    this.startingCopy = run;
    return run;
  }

  private async launchNextCopy() {
    const previous = this.copy as AppCopy | undefined;
    const activity = new PageActivity(this.mask, this.options, this.options.saveBodies ?? false, this.logs);
    const app = await this.startApp((note) => activity.addConsoleEntry(note.level, note.text, 'main process'));
    const windows = new AppWindows(app, this.options.viewport);
    const scope = new AppScope(this.options.localOnly);
    const copy = { app, windows, activity, scope, watched: new WeakSet<Page>() };
    try {
      if (this.isClosed) throw Error('Stopped');
      app.context.setDefaultTimeout(this.context.isReplay ? REPLAY_TIMEOUT_MS : ACTION_TIMEOUT_MS);
      app.context.on('page', (page) => watch(copy, page));
      for (const page of app.context.pages()) watch(copy, page);
      await scope.install(app.context);
      const page = await windows.waitForFirst();
      scope.home = page.url();
      if (this.isClosed) throw Error('Stopped');
      this.copy = copy;
      this.isUntouched = true;
      this.usePage(page);
      await activity.waitUntilSettled();
    } catch (error) {
      this.retire(copy);
      throw error;
    }
    if (previous) this.retire(previous);
  }

  private retire({ app }: AppCopy) {
    const stopping = app.stop().finally(() => this.stopping.delete(stopping));
    this.stopping.add(stopping);
  }

  /** After each step the tester goes on in the window that is in front now. */
  private async followWindows() {
    if (this.isClosed) return;
    const { app, windows, activity } = this.copy;
    const page = await windows.findCurrent();
    if (page) return this.usePage(page);
    if (this.isClosed) return;
    // Reads like an uncaught error, because that is what it is for a user.
    const reason = app.exit ? `The app quit by itself (${app.exit}).` : 'The app closed its last window.';
    activity.addConsoleEntry('error', `Uncaught end of the app: ${reason} A new copy was started.`, 'main process');
    await this.startCopy();
  }

  private usePage(page: Page) {
    this.page = page;
    this.context.page = page;
  }
}

/** The keys go past everything that Probe can replace, straight to the clipboard of the user. */
function assertClipboardUntouched(action: ReplayAction) {
  if (action.do === 'press' && CLIPBOARD_KEYS.test(action.key))
    throw Error('This key would use the clipboard of the computer, which testers may not touch. This is not a defect.');
}

function watch({ activity, watched }: AppCopy, page: Page) {
  if (watched.has(page)) return;
  watched.add(page);
  activity.watch(page);
}
