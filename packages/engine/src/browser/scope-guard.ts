import type { BrowserContext, Page, Route, WebSocketRoute } from 'playwright-core';
import { retryNetworkFailure } from '../safety/network-retry.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 10;
/** Shorter than the time that a tester's navigation may take. */
const REQUEST_TIMEOUT_MS = 8500;

/** Keeps a browser context on the target origin and, with "Local addresses only", on local networks. */
export class ScopeGuard {
  /** Why the last navigation was refused, or ''. A refused navigation explains a failed action better than its error. */
  blockedNavigation = '';
  private readonly origin: string;
  private readonly localOnly: boolean;
  private readonly blockedPaths: Set<string>;

  constructor(origin: string, localOnly: boolean, blockedPaths: string[] = []) {
    this.origin = origin;
    this.localOnly = localOnly;
    this.blockedPaths = new Set(blockedPaths.map(comparablePath));
  }

  async install(context: BrowserContext, page: Page) {
    await context.route('**/*', (route) => this.handleRequest(route));
    await context.routeWebSocket('**/*', (socket) => this.handleWebSocket(socket));
    context.on('page', (popup) => this.redirectPopup(popup, page));
  }

  throwIfNavigationBlocked() {
    if (this.blockedNavigation) throw Error(this.blockedNavigation);
  }

  private async handleRequest(route: Route) {
    const request = route.request();
    try {
      await this.fulfillWithinScope(route);
    } catch (error) {
      if (request.isNavigationRequest()) this.blockedNavigation = String(error);
      await route.abort().catch(() => {});
    }
  }

  /** Follows redirects one hop at a time, so that each destination is checked before it is requested. */
  private async fulfillWithinScope(route: Route) {
    const request = route.request();
    const isNavigation = request.isNavigationRequest();
    const requiredOrigin = isNavigation ? this.origin : undefined;
    const requestOrigin = new URL(request.url()).origin;

    let destination = new URL(request.url());
    for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
      const response = await this.fetchWithinScope(route, destination.href, requiredOrigin);
      const { location } = response.headers();
      if (!location || !REDIRECT_STATUSES.includes(response.status())) {
        await route.fulfill({ response });
        return;
      }
      destination = new URL(location, destination);
      if (isNavigation) {
        await this.assertInScope(destination.href, requiredOrigin);
        await route.fulfill({ contentType: 'text/html', body: clientSideRedirect(destination) });
        return;
      }
      if (request.method() !== 'GET' || destination.origin !== requestOrigin) break;
    }
    throw Error('Redirect blocked');
  }

  private fetchWithinScope(route: Route, url: string, requiredOrigin?: string) {
    const isRepeatable = ['GET', 'HEAD'].includes(route.request().method());
    const deadline = Date.now() + REQUEST_TIMEOUT_MS;
    const attempt = async () => {
      this.assertNotBlocked(url);
      // Each attempt looks the address up again, so each one needs the check.
      await assertUrlInScope(url, this.localOnly, requiredOrigin);
      return route.fetch({ url, maxRedirects: 0, timeout: Math.max(1, deadline - Date.now()) });
    };
    return retryNetworkFailure(isRepeatable, attempt, deadline);
  }

  /** Applies to every request, also those of scripts and frames, wherever they come from. */
  private assertNotBlocked(url: string) {
    if (this.blockedPaths.has(comparablePath(new URL(url).pathname)))
      throw Error('This address is blocked for testers');
  }

  private assertInScope(url: string, requiredOrigin?: string) {
    return retryNetworkFailure(true, () => assertUrlInScope(url, this.localOnly, requiredOrigin));
  }

  private async handleWebSocket(socket: WebSocketRoute) {
    try {
      await this.assertInScope(socket.url().replace(/^ws/, 'http'));
      socket.connectToServer();
    } catch {
      await socket.close().catch(() => {});
    }
  }

  /** Popups close; one that stays in scope opens in the tester's page instead. */
  private async redirectPopup(popup: Page, page: Page) {
    if (popup === page) return;
    const destination = popup.url();
    await popup.close().catch(() => {});
    if (destination.startsWith(this.origin + '/')) await page.goto(destination).catch(() => {});
  }
}

/** Lets the browser navigate by itself, so that the address and the next request are its own. */
function clientSideRedirect(destination: URL) {
  const safeUrl = JSON.stringify(destination.href).replaceAll('<', '\\u003c');
  return `<script>location.replace(${safeUrl})</script>`;
}

/** Servers may accept the same path in other letter case, with escapes or with doubled slashes. */
function comparablePath(path: string) {
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // Not valid escapes: compared as written.
  }
  return new URL(decoded.replace(/[/\\]+/g, '/'), 'http://site').pathname.toLowerCase().replace(/\/$/, '');
}
