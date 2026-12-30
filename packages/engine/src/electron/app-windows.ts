import type { Page } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
import { isAppPage } from '../exploration/page-identity.ts';
import { activateApp, isWindowShown, resizeWindow } from './app-guard.ts';
import type { RunningApp } from './running-app.ts';

const FIRST_WINDOW_TIMEOUT_MS = 20_000;
const REOPEN_TIMEOUT_MS = 3000;
const POLL_INTERVAL_MS = 50;
/** A hidden helper window may never load anything. */
const NEW_WINDOW = { timeout: 1500, waitUntil: 'commit' } as const;
const LOAD_TIMEOUT_MS = 10_000;
const FIRST_TEXT_TIMEOUT_MS = 3000;

/** The windows of a running app. The tester works in the one that opened last, as a user would. */
export class AppWindows {
  private readonly app: RunningApp;
  private readonly size: { w: number; h: number };
  private readonly targetIds = new WeakMap<Page, Promise<string>>();
  private readonly prepared = new WeakSet<Page>();

  constructor(app: RunningApp, size: { w: number; h: number }) {
    this.app = app;
    this.size = size;
  }

  /** The first window, once it shows something. */
  async waitForFirst(): Promise<Page> {
    const page = await this.waitForWindow(FIRST_WINDOW_TIMEOUT_MS);
    if (!page) throw Error('The app opened no window in 20 seconds.' + this.app.describeOutput());
    const hasText = () => !!document.body?.innerText.trim();
    await page.waitForFunction(hasText, undefined, { timeout: FIRST_TEXT_TIMEOUT_MS }).catch(() => {});
    return page;
  }

  /** The window in front now. One that has just been created may still be loading. On macOS an app stays when its last window closes: a click on its icon opens it again. */
  async findCurrent(): Promise<Page | null> {
    const newest = this.app.context.pages().at(-1);
    if (newest && !this.prepared.has(newest)) await newest.waitForURL(/^(?!about:)/, NEW_WINDOW).catch(() => {});
    const page = await this.findNewestShown();
    if (page || this.app.exit) return page;
    await this.app.mainProcess.evaluate(activateApp.toString()).catch(() => {});
    return this.waitForWindow(REOPEN_TIMEOUT_MS);
  }

  private async waitForWindow(timeoutMs: number) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this.app.exit) {
      const page = await this.findNewestShown();
      if (page) return page;
      await sleep(POLL_INTERVAL_MS);
    }
    return null;
  }

  private async findNewestShown() {
    const pages = this.app.context.pages().filter((page) => isAppPage(page.url()));
    for (const page of pages.reverse()) if ((await this.isShown(page)) && (await this.prepare(page))) return page;
    return null;
  }

  private async isShown(page: Page) {
    try {
      return await this.app.mainProcess.evaluate<boolean>(isWindowShown.toString(), await this.targetIdOf(page));
    } catch {
      // It is closing.
      return false;
    }
  }

  /** Every window gets the size of the tester, which the recording and the positions in it rely on. */
  private async prepare(page: Page) {
    if (this.prepared.has(page)) return true;
    try {
      await page.waitForLoadState('load', { timeout: LOAD_TIMEOUT_MS }).catch(() => {});
      const { w, h } = this.size;
      const targetId = await this.targetIdOf(page);
      await this.app.mainProcess.evaluate(resizeWindow.toString(), targetId, w, h).catch(() => {});
      await page.setViewportSize({ width: w, height: h });
      this.prepared.add(page);
      return true;
    } catch {
      return false;
    }
  }

  private targetIdOf(page: Page) {
    const existing = this.targetIds.get(page);
    if (existing) return existing;
    const known = readTargetId(page).catch((error) => {
      this.targetIds.delete(page);
      throw error;
    });
    this.targetIds.set(page, known);
    return known;
  }
}

async function readTargetId(page: Page) {
  const devTools = await page.context().newCDPSession(page);
  try {
    const { targetInfo } = await devTools.send('Target.getTargetInfo');
    return targetInfo.targetId;
  } finally {
    await devTools.detach().catch(() => {});
  }
}
