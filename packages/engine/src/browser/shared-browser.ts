import type { Browser } from 'playwright-core';
import { launchBrowser } from './launch-browser.ts';

/** The one browser process of an engine, started when it is first needed. Each tab gets its own context. */
export class SharedBrowser {
  private readonly launch: () => Promise<Browser>;
  private browser?: Promise<Browser>;

  constructor(launch: () => Promise<Browser> = () => launchBrowser()) {
    this.launch = launch;
  }

  get(): Promise<Browser> {
    this.browser ??= this.launch().catch((error) => {
      this.browser = undefined;
      throw error;
    });
    return this.browser;
  }

  async close() {
    const browser = await this.browser?.catch(() => null);
    await browser?.close();
  }
}
