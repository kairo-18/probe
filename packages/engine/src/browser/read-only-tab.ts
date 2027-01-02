import type { ReplayAction } from '@probe/contract';
import { isBlockedRoutePath, isDestructiveRoutePath, normalizeComparablePath } from '../safety/route-paths.ts';
import { isElectronAddress } from '../shared/electron-address.ts';
import type { BrowserTab, OpenTabOptions, OpenTarget } from './browser-tab.ts';

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const READ_ONLY_REPLAY_ACTIONS = new Set<ReplayAction['do']>([
  'goto',
  'back',
  'forward',
  'reload',
  'waitFor',
  'scrollTo',
]);

export type IsolatedTabBaseOptions = Omit<OpenTabOptions, 'viewport' | 'onRequest' | 'onConsoleMessage'>;

/** Shared host hooks for isolated read-only web probes (custom viewport validation and breakpoint sweeps). */
export interface IsolatedProbeHost {
  openTarget: OpenTarget;
  baseTabOptions: () => IsolatedTabBaseOptions;
  signal?: () => AbortSignal | undefined;
}

export interface ReadOnlyProbeOptions {
  openTarget: OpenTarget;
  baseTabOptions: IsolatedTabBaseOptions;
  viewport: { w: number; h: number };
  timeoutMs: number;
  signal?: AbortSignal;
  isAborted?: () => boolean;
}

/** True only for HTTP/HTTPS web targets (never Electron or Android). */
export function isWebHttpTarget(targetUrl: string, isAndroid = false) {
  return !isAndroid && !isElectronAddress(targetUrl) && /^https?:\/\//i.test(targetUrl);
}

/** Asserts that a replay sequence contains only read-only navigation actions and no malformed, destructive, or blocked routes. */
export function assertReadOnlyReplayActions(actions: ReplayAction[], blockedPaths?: string[]) {
  if (!actions.every((action) => READ_ONLY_REPLAY_ACTIONS.has(action.do)))
    throw Error(
      'Read-only verification only supports read-only navigation steps (no click, fill, select, or form actions).',
    );
  for (const action of actions) {
    if (action.do !== 'goto') continue;
    if (
      normalizeComparablePath(action.path) === null ||
      isDestructiveRoutePath(action.path) ||
      isBlockedRoutePath(action.path, blockedPaths)
    )
      throw Error('Read-only verification refused a destructive or blocked route.');
  }
}

/**
 * Runs a callback against a strictly read-only, scope-guarded isolated web tab with hard deadline and abort cleanup.
 * Blocks all non-GET/HEAD/OPTIONS HTTP requests, malformed/destructive paths, and WebSockets before they hit the
 * network while keeping ScopeGuard active for safe requests. Closes the tab immediately on timeout, pause, or cancel.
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
 * LIFO Playwright routes run before ScopeGuard: non-GET/HEAD/OPTIONS and malformed/destructive URLs (including
 * navigations, redirects, and subrequests) abort immediately; safe requests fallback to ScopeGuard.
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
    const url = request.url();
    if (!SAFE_HTTP_METHODS.has(method) || normalizeComparablePath(url) === null || isDestructiveRoutePath(url)) {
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
