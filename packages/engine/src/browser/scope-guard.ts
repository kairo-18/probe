import { isIP } from 'node:net';
import type { APIResponse, BrowserContext, Page, Request, Route, WebSocketRoute } from 'playwright-core';
import { retryNetworkFailure } from '../safety/network-retry.ts';
import { resolveScopedUrl } from '../safety/network-scope.ts';
import { bridgePinnedWebSocket, pinnedFetch, type PinnedResponse } from '../safety/pinned-request.ts';
import { isDestructiveRoutePath } from './read-only-tab.ts';

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 10;
/** Shorter than the time that a tester's navigation may take. */
const REQUEST_TIMEOUT_MS = 8500;

type ScopedReply = { kind: 'playwright'; response: APIResponse } | { kind: 'pinned'; response: PinnedResponse };

/** Keeps a browser context on the target origin and, with "Local addresses only", on local networks. */
export class ScopeGuard {
  /** Why the last navigation was refused, or ''. A refused navigation explains a failed action better than its error. */
  blockedNavigation = '';
  private readonly origin: string;
  private readonly localOnly: boolean;
  private readonly blockPrivate: boolean;
  private readonly blockDestructive: boolean;
  private readonly blockedPaths: Set<string>;
  private context?: BrowserContext;

  constructor(
    origin: string,
    localOnly: boolean,
    blockedPaths: string[] = [],
    blockPrivate = false,
    blockDestructive = false,
  ) {
    this.origin = origin;
    this.localOnly = localOnly;
    this.blockPrivate = blockPrivate;
    this.blockDestructive = blockDestructive;
    this.blockedPaths = new Set(blockedPaths.map(comparablePath));
  }

  async install(context: BrowserContext, page: Page) {
    this.context = context;
    await context.route('**/*', (route) => this.handleRequest(route));
    await context.routeWebSocket('**/*', (socket) => this.handleWebSocket(socket));
    context.on('page', (popup) => this.redirectPopup(popup, page));
  }

  throwIfNavigationBlocked() {
    if (this.blockedNavigation) throw Error(this.blockedNavigation);
  }

  private async handleRequest(route: Route) {
    const request = route.request();
    const isMainNavigation = isMainFrameNavigation(request);
    try {
      await this.fulfillWithinScope(route);
    } catch (error) {
      if (isMainNavigation) this.blockedNavigation = String(error);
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
      const reply = await this.fetchWithinScope(route, destination, requiredOrigin);
      const { status, location } = readRedirectInfo(reply);
      if (!location || !REDIRECT_STATUSES.includes(status)) return fulfillReply(route, reply);
      destination = new URL(location, destination);
      if (isNavigation) {
        this.assertNotBlocked(destination.href);
        await this.resolveInScope(destination.href, requiredOrigin);
        await fulfillNavigationRedirect(route, reply, destination, status, request.method());
        return;
      }
      if (request.method() !== 'GET' || destination.origin !== requestOrigin) break;
    }
    throw Error('Redirect blocked');
  }

  private fetchWithinScope(route: Route, destination: URL, requiredOrigin?: string): Promise<ScopedReply> {
    const isRepeatable = ['GET', 'HEAD'].includes(route.request().method());
    const deadline = Date.now() + REQUEST_TIMEOUT_MS;
    const attempt = async (): Promise<ScopedReply> => {
      this.assertNotBlocked(destination.href);
      // Each attempt looks the address up again, so each one needs the check.
      const { addresses } = await resolveScopedUrl(destination.href, this.localOnly, requiredOrigin, this.blockPrivate);
      const timeout = Math.max(1, deadline - Date.now());
      const host = destination.hostname.replace(/^\[|\]$/g, '');
      if (!isIP(host) && addresses.length && this.context) {
        const response = await pinnedFetch(destination, addresses, route.request(), this.context, timeout);
        return { kind: 'pinned', response };
      }
      const response = await route.fetch({ url: destination.href, maxRedirects: 0, timeout });
      return { kind: 'playwright', response };
    };
    return retryNetworkFailure(isRepeatable, attempt, deadline);
  }

  /** Applies to every request, also those of scripts and frames, wherever they come from. */
  private assertNotBlocked(url: string) {
    const pathname = new URL(url).pathname;
    if (hasInvalidPercentEscape(pathname) || this.blockedPaths.has(comparablePath(pathname)))
      throw Error('This address is blocked for testers');
    if (this.blockDestructive && isDestructiveRoutePath(url))
      throw Error('This destructive address is blocked in read-only mode');
  }

  private resolveInScope(url: string, requiredOrigin?: string) {
    return retryNetworkFailure(true, () => resolveScopedUrl(url, this.localOnly, requiredOrigin, this.blockPrivate));
  }

  private async handleWebSocket(socket: WebSocketRoute) {
    try {
      const httpUrl = socket.url().replace(/^ws/, 'http');
      this.assertNotBlocked(httpUrl);
      const { url, addresses } = await this.resolveInScope(httpUrl);
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (!isIP(host) && addresses.length) bridgePinnedWebSocket(socket, addresses);
      else socket.connectToServer();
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

function isMainFrameNavigation(request: Request) {
  if (!request.isNavigationRequest()) return false;
  try {
    return !request.frame().parentFrame();
  } catch {
    return true;
  }
}

function readRedirectInfo(reply: ScopedReply) {
  if (reply.kind === 'pinned') return { status: reply.response.status, location: reply.response.headers.location };
  return { status: reply.response.status(), location: reply.response.headers().location };
}

function fulfillReply(route: Route, reply: ScopedReply) {
  if (reply.kind === 'pinned') return route.fulfill(reply.response);
  return route.fulfill({ response: reply.response });
}

/** Preserves method/body for 307/308 POST redirects; uses client-side redirect otherwise so the address updates cleanly. */
function fulfillNavigationRedirect(route: Route, reply: ScopedReply, destination: URL, status: number, method: string) {
  if ((status === 307 || status === 308) && method !== 'GET' && method !== 'HEAD') return fulfillReply(route, reply);
  return route.fulfill({ contentType: 'text/html', body: clientSideRedirect(destination) });
}

/** Lets the browser navigate by itself, so that the address and the next request are its own. */
function clientSideRedirect(destination: URL) {
  const safeUrl = JSON.stringify(destination.href).replaceAll('<', '\\u003c');
  return `<script>location.replace(${safeUrl})</script>`;
}

function hasInvalidPercentEscape(path: string) {
  return /%(?![0-9a-f]{2})/i.test(path);
}

/** Servers may accept the same path in other letter case, with escapes or with doubled slashes. */
function comparablePath(path: string) {
  const decoded = path.replace(/%[0-9a-f]{2}/gi, (escape) => {
    try {
      return decodeURIComponent(escape);
    } catch {
      return escape;
    }
  });
  return new URL(decoded.replace(/[/\\]+/g, '/'), 'http://site').pathname.toLowerCase().replace(/\/$/, '');
}
