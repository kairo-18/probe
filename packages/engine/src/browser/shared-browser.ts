import type { Browser } from 'playwright-core';
import { launchBrowser } from './launch-browser.ts';

/** The one browser process of an engine, started when it is first needed. Each tab gets its own context. */
export class SharedBrowser {
  private readonly launch: () => Promise<Browser>;
  private browser?: Promise<Browser>;

  constructor(launch: () => Promise<Browser> = () => launchBrowser()) {
    this.launch = launch;
  }

  async get(): Promise<Browser> {
    if (this.browser) {
      const existing = await this.browser.catch(() => null);
      if (existing?.isConnected()) return existing;
      this.browser = undefined;
    }
    this.browser ??= this.launch()
      .then((browser) => {
        browser.once('disconnected', () => {
          this.browser = undefined;
        });
        return browser;
      })
      .catch((error) => {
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
