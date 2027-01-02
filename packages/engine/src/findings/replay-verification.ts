import { setTimeout as sleep } from 'node:timers/promises';
import type { BugCheck, Finding, ReplayAction } from '@probe/contract';
import { areAllChecksTrue, countMatches } from '../browser/bug-checks.ts';
import type { BrowserState } from '../browser/browser-state.ts';
import type { ActivityLogs } from '../browser/page-activity.ts';
import { MissingReplayControl, type BrowserTab, type OpenTarget } from '../browser/browser-tab.ts';
import { takeMaskedScreenshot } from '../browser/masked-screenshot.ts';
import { assertReadOnlyReplayActions, installReadOnlyNetworkGuard, isWebHttpTarget } from '../browser/read-only-tab.ts';
import { isElectronAddress } from '../shared/electron-address.ts';
import { pagePath } from '../shared/page-identity.ts';
import { newAccountId, renameAccount } from '../shared/made-up-account.ts';
import { shorterReplay, shorterSteps } from './shorter-replay.ts';
import { explainBlockedStep } from './replay-failure.ts';
import { assertTargetReachable } from '../projects/target-project.ts';

const SLOW_RESULT_MS = 6000;
const STEADY_RESULT_MS = 800;
const CHECK_INTERVAL_MS = 100;

/** Checks that may be true from the first load. The others must be seen to change during the replay. */
const MAY_HOLD_FROM_START: BugCheck['type'][] = [
  'elementCovered',
  'horizontalOverflow',
  'brokenImage',
  'consoleError',
  'requestStatus',
];

/** The checks do not depend on what the tester did. A longer reproduction must not hide that. */
const NEVER_FALSE = 'Checks already held on entry and never became false.';

/** More of what the tester did, for when the reported steps are not enough. */
export interface LongerRepro {
  /** With the values as typed. */
  actions: ReplayAction[];
  /** What is stored in the finding when these actions are the reproduction. */
  maskedActions: ReplayAction[];
  /** Position of the first reported action. What was logged before it says nothing about the bug. */
  reportedFrom: number;
  /** See `Finding.repro.accountId`. */
  accountId?: string;
}

/** 'absent' = every step ran and the bug did not show. 'unclear' = the replay could not tell. */
type ReplayResult =
  | { outcome: 'reproduced'; lengths: number[] }
  | { outcome: 'absent' | 'unclear' | 'blocked'; reason: string; screenshot?: Buffer; mayTrySetup?: boolean };

export interface ReplayRequest {
  finding: Finding;
  regression?: { expectedText: string; passed: boolean };
  targetUrl: string;
  localOnly: boolean;
  instructions: string;
  /** Paths of the site that may not be loaded. */
  blockedPaths?: string[];
  /** Of the user that found it. */
  signInState?: BrowserState;
  /** Tokens of all saved users in the session, so diagnostics and blocked screenshots mask sibling users too. */
  secretTokens?: string[];
  maskSecrets?: boolean;
  /** With the values as typed: the copy stored in the finding is masked. */
  actions: ReplayAction[];
  /** Used for all replays when the first replay of `actions` does not show the bug and one of these does. */
  longerRepro?: LongerRepro;
  /** Called whenever the finding's verification progress changes. */
  onProgress: () => void;
  saveScreenshot?: (jpeg: Buffer) => string | undefined;
  signal: AbortSignal;
}

/** Replays a finding from a clean browser as often as planned, without a model, and records the verdict on it. */
export async function verifyByReplay(openTarget: OpenTarget, request: ReplayRequest) {
  const { finding, targetUrl, localOnly, onProgress, signal } = request;
  delete finding.shorterSteps;
  delete finding.replayScreenshot;
  await assertTargetReachable(targetUrl, localOnly);

  const { replays } = finding;
  const first = await replayFirst(openTarget, request);
  if (first.longerRepro) {
    const { maskedActions, reportedFrom, accountId } = first.longerRepro;
    Object.assign(finding.repro, { actions: maskedActions, reportedFrom, accountId });
  }
  const actions = first.longerRepro?.actions ?? request.actions;
  let lengths = first.result.outcome === 'reproduced' ? first.result.lengths : [];
  let absentCount = 0;
  for (let replay = 0; replay < replays.planned && !signal.aborted; replay++) {
    const result = replay === 0 ? first.result : await replayOnce(openTarget, { ...request, actions });
    if (signal.aborted) break;
    if (result.outcome === 'reproduced') {
      replays.reproduced++;
      lengths = lengths.filter((length) => result.lengths.includes(length));
    } else if (!replays.blocked) {
      finding.verificationNote = result.reason;
      if (result.screenshot && request.saveScreenshot)
        finding.replayScreenshot = request.saveScreenshot(result.screenshot);
    }
    if (result.outcome === 'absent') absentCount++;
    if (result.outcome === 'blocked') replays.blocked = (replays.blocked ?? 0) + 1;
    replays.completed++;
    finding.runsText = `${replays.reproduced} of ${replays.planned} replays`;
    onProgress();
  }

  finding.checkedAt = Date.now();
  finding.verification = replays.reproduced === replays.planned ? 'Verified' : 'Not verified';
  if (finding.verification === 'Verified') {
    finding.verifiedAt ??= Date.now();
    if (!signal.aborted && lengths.length) finding.shorterSteps = shorterSteps(finding.repro.actions, lengths[0]!);
  } else if (replays.reproduced && absentCount) finding.verification = 'Intermittent';
  else if (replays.blocked) finding.verification = 'Replay blocked';
  else if (absentCount === replays.planned)
    finding.verification = finding.wasVerified ? 'No longer reproduces' : 'Not reproduced';
  if (signal.aborted) {
    finding.verification = 'Interrupted';
    finding.verificationNote = 'Verification stopped.';
    finding.runsText = `${replays.completed} of ${replays.planned} completed`;
  }
  onProgress();
  return finding;
}

/**
 * Finds out which reproduction to use: the reported steps, or everything since the first page when only that shows the
 * bug. Either way the bug must show in every planned replay of the one that is used.
 */
async function replayFirst(
  openTarget: OpenTarget,
  request: ReplayRequest,
): Promise<{ result: ReplayResult; longerRepro?: LongerRepro }> {
  const { finding, longerRepro, signal } = request;
  const result = await replayOnce(openTarget, request);
  // Read-only findings never expand into speculative longer setup journeys, and blocked actions never retry.
  const mayNeedMoreSteps =
    !finding.repro.readOnly && result.outcome !== 'reproduced' && result.mayTrySetup && !signal.aborted;
  if (!longerRepro || !mayNeedMoreSteps) return { result };
  const { actions, reportedFrom, accountId } = longerRepro;
  const longerFinding = { ...finding, repro: { ...finding.repro, reportedFrom, accountId } };
  const longerResult = await replayOnce(openTarget, { ...request, finding: longerFinding, actions });
  return longerResult.outcome === 'reproduced' ? { result: longerResult, longerRepro } : { result };
}

async function replayOnce(openTarget: OpenTarget, request: ReplayRequest): Promise<ReplayResult> {
  const { finding, targetUrl, localOnly, instructions, blockedPaths, signInState, signal } = request;
  const isReadOnly = Boolean(finding.repro.readOnly);
  if (isReadOnly) {
    if (!isWebHttpTarget(targetUrl, Boolean(finding.android)))
      return { outcome: 'blocked', reason: 'Read-only replay is only supported for HTTP(S) web targets.' };
    try {
      assertReadOnlyReplayActions(request.actions, blockedPaths);
    } catch (error) {
      return { outcome: 'blocked', reason: error instanceof Error ? error.message : String(error) };
    }
  }
  const tab = await openTarget({
    targetUrl,
    viewport: finding.viewport,
    localOnly,
    instructions,
    blockedPaths,
    maskSecrets: request.maskSecrets,
    signInState,
    secretTokens: request.secretTokens,
    isReplay: true,
    blockDestructive: isReadOnly,
  });
  let sawWrite = false;
  if (request.longerRepro && !isReadOnly) {
    tab.page.context().on('request', (entry) => {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(entry.method())) sawWrite = true;
    });
    tab.page.on('websocket', () => {
      sawWrite = true;
    });
  }
  const closeTab = () => void tab.close();
  signal.addEventListener('abort', closeTab, { once: true });
  try {
    if (isReadOnly) await installReadOnlyNetworkGuard(tab);
    const result = await replayActions(tab, request);
    if (result.outcome !== 'reproduced' && request.longerRepro && !isReadOnly) {
      const passive = result.outcome === 'absent' && request.actions.every(isPassive);
      result.mayTrySetup = !sawWrite && (passive || result.mayTrySetup);
    }
    return result;
  } catch (error) {
    if (signal.aborted) return { outcome: 'unclear', reason: 'Verification stopped.' };
    if (tab.page.isClosed()) throw Error('Browser closed during verification', { cause: error });
    return { outcome: 'blocked', reason: 'Could not evaluate the page during replay.' };
  } finally {
    signal.removeEventListener('abort', closeTab);
    await tab.close();
  }
}

/** The checks must be false at some point after the entry page loads, or they do not depend on the actions. */
async function replayActions(tab: BrowserTab, request: ReplayRequest): Promise<ReplayResult> {
  const { targetUrl, signal, regression } = request;
  const { actions, checks } = withFreshAccount(request);
  const { reportedFrom = 0 } = request.finding.repro;
  let loggedBefore = { network: 0, console: 0 };
  const readLogs = (): ActivityLogs => ({
    network: tab.logs.network.slice(loggedBefore.network),
    console: tab.logs.console.slice(loggedBefore.console),
  });
  let wereChecksFalse = checks.every((check) => MAY_HOLD_FROM_START.includes(check.type));
  const shorter = shorterReplay(tab, request.finding, actions, checks);
  const firstCounts = new Map<string, number[]>();
  const observeChecks = async () => {
    if (wereChecksFalse) return;
    wereChecksFalse = !(await areAllChecksTrue(tab.page, checks, readLogs()));
    const path = pagePath(tab.page.url());
    if (!firstCounts.has(path)) firstCounts.set(path, await countAllMatches(tab, checks));
  };
  // Only a page is opened, for example one that this user should not see: compare it with the start page.
  if (!wereChecksFalse && actions.length === 1 && !opensStartPage(actions[0]!, targetUrl)) {
    await tab.act({ do: 'goto', path: startPath(targetUrl) });
    await observeChecks();
    forgetActivity(tab);
  }
  for (const [index, action] of actions.entries()) {
    signal.throwIfAborted();
    const hasEntryPageLoaded = index > 0;
    if (hasEntryPageLoaded) await observeChecks();
    if (wereChecksFalse && !regression) await shorter.observe(index).catch(() => {});
    if (index === reportedFrom) loggedBefore = { network: tab.logs.network.length, console: tab.logs.console.length };
    try {
      const keyPresses = await tab.act(action, undefined, observeChecks);
      if (keyPresses?.missedControl) throw Error(`Focus did not reach "${keyPresses.missedControl}".`);
    } catch (error) {
      if (signal.aborted || tab.page.isClosed()) throw error;
      const reason = await explainBlockedStep(tab, action, index, actions, request.finding.repro.accountId, error);
      const screenshot =
        request.saveScreenshot && !request.finding.replays.blocked
          ? await takeMaskedScreenshot(tab).catch(() => undefined)
          : undefined;
      const mayTrySetup = error instanceof MissingReplayControl && actions.slice(0, index).every(isPassive);
      return { outcome: 'blocked', reason, screenshot, mayTrySetup };
    }
  }
  // Data of an earlier replay may show the bug from the start. The actions then add to it, on the same page.
  const haveActionsAddedMatch = async () => {
    const before = firstCounts.get(pagePath(tab.page.url()));
    return !!before && (await countAllMatches(tab, checks)).some((count, index) => count > before[index]!);
  };
  if (await doChecksHoldAtEnd(tab, checks, readLogs))
    return wereChecksFalse || (await haveActionsAddedMatch())
      ? { outcome: 'reproduced', lengths: shorter.confirmedLengths(request.longerRepro) }
      : { outcome: 'unclear', reason: NEVER_FALSE };
  if (regression) {
    regression.passed =
      (await tab.page.getByText(regression.expectedText, { exact: true }).filter({ visible: true }).count()) > 0;
    if (!regression.passed) return { outcome: 'absent', reason: 'Expected text was not visible after replay.' };
  }
  return { outcome: 'absent', reason: 'The final checks did not hold.' };
}

/**
 * A site shows the result of an action once its requests are over. A desktop app gives no such sign: its checks get time
 * to become true, and must then stay true, because what is still on its way can pass for something that is missing.
 */
async function doChecksHoldAtEnd(tab: BrowserTab, checks: BugCheck[], readLogs: () => ActivityLogs) {
  const areTrue = () => areAllChecksTrue(tab.page, checks, readLogs());
  if (!tab.isSlowToReact) return areTrue();
  const deadline = Date.now() + SLOW_RESULT_MS;
  let trueSince: number | null = null;
  while (Date.now() < deadline) {
    if (!(await areTrue())) trueSince = null;
    else if (Date.now() - (trueSince ??= Date.now()) >= STEADY_RESULT_MS) return true;
    await sleep(CHECK_INTERVAL_MS);
  }
  return false;
}

function countAllMatches({ page }: BrowserTab, checks: BugCheck[]) {
  return Promise.all(checks.map((check) => countMatches(page, check)));
}

function withFreshAccount({ finding, actions }: ReplayRequest) {
  const { accountId, checks } = finding.repro;
  return accountId ? renameAccount({ actions, checks }, accountId, newAccountId()) : { actions, checks };
}

function startPath(targetUrl: string) {
  const { pathname, search, hash } = new URL(targetUrl);
  return pathname + search + hash;
}

function opensStartPage(action: ReplayAction, targetUrl: string) {
  if (isElectronAddress(targetUrl)) return action.do === 'goto';
  return action.do === 'goto' && new URL(action.path, targetUrl).href === new URL(targetUrl).href;
}

/** Checks on requests and errors are about the page of the bug only. */
function forgetActivity({ logs }: BrowserTab) {
  logs.network.length = 0;
  logs.console.length = 0;
}

function isPassive(action: ReplayAction) {
  return action.do === 'goto' || action.do === 'waitFor' || action.do === 'scrollTo';
}
