import type { ReplayAction } from '@probe/contract';
import type { BrowserTab, OpenTabOptions, OpenTarget } from './browser-tab.ts';
import { isElectronAddress } from '../electron/electron-address.ts';

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_ONLY_REPLAY_ACTIONS = new Set<ReplayAction['do']>([
  'goto',
  'back',
  'forward',
  'reload',
  'waitFor',
  'scrollTo',
]);
const DESTRUCTIVE_PATH_PATTERN =
  /(?:^|\/)(?:log-?out|sign-?out|delete|remove|destroy|cancel|reset|revoke|unsubscribe|deactivate|purge|pay)(?:\/|$|\?|#)/i;

export interface ReadOnlyProbeOptions {
  openTarget: OpenTarget;
  baseTabOptions: Omit<OpenTabOptions, 'viewport' | 'onRequest' | 'onConsoleMessage'>;
  viewport: { w: number; h: number };
  timeoutMs: number;
  signal?: AbortSignal;
  isAborted?: () => boolean;
}

/** True only for HTTP/HTTPS web targets (never Electron or Android). */
export function isWebHttpTarget(targetUrl: string, isAndroid = false) {
  return !isAndroid && !isElectronAddress(targetUrl) && /^https?:\/\//i.test(targetUrl);
}

/** True when a route path or URL looks destructive or session-mutating and must never be probed or replayed read-only. */
export function isDestructiveRoutePath(routeOrUrl: string) {
  try {
    const parsed = new URL(routeOrUrl, 'http://localhost');
    return DESTRUCTIVE_PATH_PATTERN.test(parsed.pathname + parsed.hash);
  } catch {
    return DESTRUCTIVE_PATH_PATTERN.test(routeOrUrl);
  }
}

/** True when a route path matches one of the session's blocked paths. */
export function isBlockedRoutePath(routePath: string, blockedPaths?: string[]) {
  if (!blockedPaths?.length) return false;
  const pathname = normalizeComparablePath(routePath);
  return blockedPaths.some((blocked) => normalizeComparablePath(blocked) === pathname);
}

/** Asserts that a replay sequence contains only read-only navigation actions and no destructive or blocked routes. */
export function assertReadOnlyReplayActions(actions: ReplayAction[], blockedPaths?: string[]) {
  if (!actions.every((action) => READ_ONLY_REPLAY_ACTIONS.has(action.do)))
    throw Error(
      'Read-only verification only supports read-only navigation steps (no click, fill, select, or form actions).',
    );
  for (const action of actions) {
    if (action.do !== 'goto') continue;
    if (isDestructiveRoutePath(action.path) || isBlockedRoutePath(action.path, blockedPaths))
      throw Error('Read-only verification refused a destructive or blocked route.');
  }
}

/**
 * Runs a callback against a strictly read-only, scope-guarded isolated web tab with hard deadline and abort cleanup.
 * Blocks all non-GET/HEAD/OPTIONS HTTP requests, destructive paths, and WebSockets before they hit the network while
 * keeping ScopeGuard active for safe requests. Closes the tab immediately on timeout, pause, or cancellation.
 */
export async function withReadOnlyProbeTab<Result>(
  options: ReadOnlyProbeOptions,
  run: (tab: BrowserTab, signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  if (!isWebHttpTarget(options.baseTabOptions.targetUrl))
    throw Error('Isolated read-only probe is only supported for HTTP(S) web targets.');
  if (options.signal?.aborted || options.isAborted?.()) throw Error('Probe aborted');

  const controller = new AbortController();
  const abortProbe = (reason: string) => {
    if (!controller.signal.aborted) controller.abort(Error(reason));
  };
  const onExternalAbort = () => abortProbe('Probe cancelled');
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => abortProbe('Probe timed out'), Math.max(50, options.timeoutMs));
  timer.unref?.();

  let tab: BrowserTab | undefined;
  const onAbortCloseTab = () => void tab?.close();
  controller.signal.addEventListener('abort', onAbortCloseTab, { once: true });

  try {
    tab = await openWithAbort(options, controller.signal);
    if (controller.signal.aborted || options.isAborted?.()) throw Error('Probe aborted');
    await installReadOnlyNetworkGuard(tab, options.timeoutMs);
    if (controller.signal.aborted || options.isAborted?.()) throw Error('Probe aborted');
    return await raceWithAbort(run(tab, controller.signal), controller.signal);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
    controller.signal.removeEventListener('abort', onAbortCloseTab);
    await tab?.close();
  }
}

/**
 * LIFO Playwright routes run before ScopeGuard: non-GET/HEAD/OPTIONS and destructive URLs (including navigations,
 * redirects, and subrequests) abort immediately; safe requests fallback to ScopeGuard for origin/localOnly/blockedPaths.
 */
export async function installReadOnlyNetworkGuard(tab: BrowserTab, timeoutMs?: number) {
  const context = tab.page.context();
  if (timeoutMs !== undefined) {
    tab.page.setDefaultNavigationTimeout(timeoutMs);
    tab.page.setDefaultTimeout(Math.min(timeoutMs, 1500));
  }
  await context.route('**/*', async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    if (!SAFE_HTTP_METHODS.has(method) || isDestructiveRoutePath(request.url())) {
      await route.abort('blockedbyclient').catch(() => {});
      return;
    }
    await route.fallback().catch(() => {});
  });
  await context.routeWebSocket('**/*', async (socket) => {
    await socket.close().catch(() => {});
  });
}

async function openWithAbort(options: ReadOnlyProbeOptions, signal: AbortSignal): Promise<BrowserTab> {
  const opening = options.openTarget({
    ...options.baseTabOptions,
    viewport: options.viewport,
    isReplay: false,
    blockDestructive: true,
  });
  // Ensure a tab that finishes opening after an abort is still closed immediately.
  const guarded = opening.then((opened) => {
    if (signal.aborted) {
      void opened.close();
      throw Error('Probe aborted');
    }
    return opened;
  });
  return raceWithAbort(guarded, signal);
}

function raceWithAbort<Value>(promise: Promise<Value>, signal: AbortSignal): Promise<Value> {
  if (signal.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : Error('Probe aborted'));
  return new Promise<Value>((resolve, reject) => {
    const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : Error('Probe aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function normalizeComparablePath(address: string) {
  try {
    const pathname = new URL(address, 'http://localhost').pathname;
    return pathname.replace(/\/+$/, '') || '/';
  } catch {
    return address.split(/[?#]/, 1)[0]!.replace(/\/+$/, '') || '/';
  }
}
