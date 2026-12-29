import type { OpenTabOptions } from '../browser/browser-tab.ts';
import { toAppPath } from './electron-address.ts';
import { ElectronTab } from './electron-tab.ts';
import { findElectronApp } from './find-app.ts';
import { PrivateRuntimes } from './private-runtime.ts';
import { RunningApp } from './running-app.ts';

/** Opens desktop apps for testers and replays, each in copies of its own. */
export class ElectronApps {
  private readonly runtimes = new PrivateRuntimes();
  private readonly openTabs = new Set<ElectronTab>();
  private readonly starting = new Set<Promise<unknown>>();

  async open(options: OpenTabOptions) {
    const app = findElectronApp(toAppPath(options.targetUrl));
    const start = ElectronTab.open(async (onNote) => {
      const executable = await this.runtimes.prepare(app.bundle);
      const startApp = () => RunningApp.start({ app, executable, onNote });
      // Seldom, macOS ends a new process while it starts. Nothing was done with it, so another one can take its place.
      return startApp().catch(startApp);
    }, options);
    this.starting.add(start);
    const tab = await start.finally(() => this.starting.delete(start));
    this.openTabs.add(tab);
    const { close } = tab;
    tab.close = () => close().finally(() => this.openTabs.delete(tab));
    return tab;
  }

  /** Ends what still runs and removes every file. */
  async close() {
    await Promise.allSettled(this.starting);
    await Promise.allSettled([...this.openTabs].map((tab) => tab.close()));
    await this.runtimes.remove();
  }
}
