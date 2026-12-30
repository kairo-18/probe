import { isIP } from 'node:net';
import type { APIResponse, BrowserContext, Request, Route, WebSocketRoute } from 'playwright-core';
import { LEAVES_ORIGIN, resolveScopedUrl } from '../safety/network-scope.ts';
import { bridgePinnedWebSocket, pinnedFetch, type PinnedResponse } from '../safety/pinned-request.ts';

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 10;
const REQUEST_TIMEOUT_MS = 8500;

type ScopedReply = { kind: 'playwright'; response: APIResponse } | { kind: 'pinned'; response: PinnedResponse };

/**
 * Keeps the windows of a desktop app on its own pages and, with "Local addresses only", their requests on local
 * networks. What the main process of the app requests by itself does not pass here.
 */
export class AppScope {
  blockedNavigation = '';
  /** The page of the first window. Set once it is known. */
  home = '';
  private readonly localOnly: boolean;
  private context?: BrowserContext;

  constructor(localOnly: boolean) {
    this.localOnly = localOnly;
  }

  /** Only web addresses: the app serves its own scheme and files itself. */
  async install(context: BrowserContext) {
    this.context = context;
    await context.route(/^https?:/, (route) => this.handleRequest(route));
    await context.routeWebSocket(/^wss?:/, (socket) => this.handleWebSocket(socket));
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

  private async fulfillWithinScope(route: Route) {
    const request = route.request();
    const isNavigation = request.isNavigationRequest();
    const requestOrigin = new URL(request.url()).origin;

    let destination = new URL(request.url());
    for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
      this.assertAllowedOrigin(destination.href, isNavigation);
      const reply = await this.fetchHop(route, destination);
      const { status, location } = readRedirectInfo(reply);
      if (!location || !REDIRECT_STATUSES.includes(status)) return fulfillReply(route, reply);
      destination = new URL(location, destination);
      if (isNavigation) {
        this.assertAllowedOrigin(destination.href, true);
        await resolveScopedUrl(destination.href, this.localOnly);
        if ((status === 307 || status === 308) && request.method() !== 'GET' && request.method() !== 'HEAD')
          return fulfillReply(route, reply);
        const safeUrl = JSON.stringify(destination.href).replaceAll('<', '\\u003c');
        await route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${safeUrl})</script>` });
        return;
      }
      if (request.method() !== 'GET' || destination.origin !== requestOrigin) break;
    }
    throw Error('Redirect blocked');
  }

  private assertAllowedOrigin(url: string, isNavigation: boolean) {
    if (isNavigation && this.home && !isSameSite(url, this.home)) throw Error(LEAVES_ORIGIN);
  }

  private async fetchHop(route: Route, destination: URL): Promise<ScopedReply> {
    const { addresses } = await resolveScopedUrl(destination.href, this.localOnly);
    const host = destination.hostname.replace(/^\[|\]$/g, '');
    if (!isIP(host) && addresses.length && this.context) {
      const response = await pinnedFetch(destination, addresses, route.request(), this.context, REQUEST_TIMEOUT_MS);
      return { kind: 'pinned', response };
    }
    const response = await route.fetch({ url: destination.href, maxRedirects: 0, timeout: REQUEST_TIMEOUT_MS });
    return { kind: 'playwright', response };
  }

  private async handleWebSocket(socket: WebSocketRoute) {
    try {
      const httpUrl = socket.url().replace(/^ws/, 'http');
      const { url, addresses } = await resolveScopedUrl(httpUrl, this.localOnly);
      const host = url.hostname.replace(/^\[|\]$/g, '');
      if (!isIP(host) && addresses.length) bridgePinnedWebSocket(socket, addresses);
      else socket.connectToServer();
    } catch {
      await socket.close().catch(() => {});
    }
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

function isSameSite(url: string, home: string) {
  const target = new URL(url);
  const start = new URL(home);
  if (/^https?:$/.test(start.protocol)) return target.origin === start.origin;
  return target.protocol === start.protocol && target.host === start.host;
}
