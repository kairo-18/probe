import type { BrowserContext, Route } from 'playwright-core';
import { assertUrlInScope, LEAVES_ORIGIN } from '../safety/network-scope.ts';

/**
 * Keeps the windows of a desktop app on its own pages and, with "Local addresses only", their requests on local
 * networks. What the main process of the app requests by itself does not pass here.
 */
export class AppScope {
  blockedNavigation = '';
  /** The page of the first window. Set once it is known. */
  home = '';
  private readonly localOnly: boolean;

  constructor(localOnly: boolean) {
    this.localOnly = localOnly;
  }

  /** Only web addresses: the app serves its own scheme and files itself. */
  async install(context: BrowserContext) {
    await context.route(/^https?:/, (route) => this.handleRequest(route));
  }

  throwIfNavigationBlocked() {
    if (this.blockedNavigation) throw Error(this.blockedNavigation);
  }

  private async handleRequest(route: Route) {
    const request = route.request();
    const isNavigation = request.isNavigationRequest() && !request.frame().parentFrame();
    try {
      if (isNavigation && this.home && !isSameSite(request.url(), this.home)) throw Error(LEAVES_ORIGIN);
      await assertUrlInScope(request.url(), this.localOnly);
      await route.continue();
    } catch (error) {
      if (isNavigation) this.blockedNavigation = String(error);
      await route.abort().catch(() => {});
    }
  }
}

function isSameSite(url: string, home: string) {
  return new URL(url).host === new URL(home).host;
}
