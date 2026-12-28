import { setTimeout as sleep } from 'node:timers/promises';
import type { BugCheck, Finding, ReplayAction } from '@probe/contract';
import { areAllChecksTrue, countMatches } from '../browser/bug-checks.ts';
import type { BrowserState } from '../browser/browser-state.ts';
import type { ActivityLogs } from '../browser/page-activity.ts';
import type { BrowserTab, OpenTarget } from '../browser/browser-tab.ts';
import { isElectronAddress } from '../electron/electron-address.ts';
import { pagePath } from '../exploration/page-identity.ts';
import { newAccountId, renameAccount } from '../shared/made-up-account.ts';
import { assertTargetReachable } from '../projects/target-project.ts';

const SLOW_RESULT_MS = 6000;
const STEADY_RESULT_MS = 800;
const CHECK_INTERVAL_MS = 100;

/** Checks that may be true from the first load. The others must be seen to change during the replay. */
const MAY_HOLD_FROM_START: BugCheck['type'][] = [
  'elementCovered',
  'horizontalOverflow',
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
type ReplayResult = { outcome: 'reproduced' } | { outcome: 'absent' | 'unclear'; reason: string };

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
  /** With the values as typed: the copy stored in the finding is masked. */
  actions: ReplayAction[];
  /** Used for all replays when the first replay of `actions` does not show the bug and one of these does. */
  longerRepro?: LongerRepro;
  /** Called whenever the finding's verification progress changes. */
  onProgress: () => void;
  signal: AbortSignal;
}

/** Replays a finding from a clean browser as often as planned, without a model, and records the verdict on it. */
export async function verifyByReplay(openTarget: OpenTarget, request: ReplayRequest) {
  const { finding, targetUrl, localOnly, onProgress, signal } = request;
  await assertTargetReachable(targetUrl, localOnly);

  const { replays } = finding;
  const first = await replayFirst(openTarget, request);
  if (first.longerRepro) {
    const { maskedActions, reportedFrom, accountId } = first.longerRepro;
    Object.assign(finding.repro, { actions: maskedActions, reportedFrom, accountId });
  }
  const actions = first.longerRepro?.actions ?? request.actions;
  let absentCount = 0;
  for (let replay = 0; replay < replays.planned && !signal.aborted; replay++) {
    const result = replay === 0 ? first.result : await replayOnce(openTarget, { ...request, actions });
    if (signal.aborted) break;
    if (result.outcome === 'reproduced') replays.reproduced++;
    else finding.verificationNote = result.reason;
    if (result.outcome === 'absent') absentCount++;
    replays.completed++;
    finding.runsText = `${replays.reproduced} of ${replays.planned} replays`;
    onProgress();
  }

  finding.checkedAt = Date.now();
  finding.verification = replays.reproduced === replays.planned ? 'Verified' : 'Not verified';
  if (finding.verification === 'Verified') finding.verifiedAt ??= Date.now();
  if (finding.wasVerified && absentCount === replays.planned) finding.verification = 'No longer reproduces';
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
  const mayNeedMoreSteps = result.outcome !== 'reproduced' && result.reason !== NEVER_FALSE && !signal.aborted;
  if (!longerRepro || !mayNeedMoreSteps) return { result };
  const { actions, reportedFrom, accountId } = longerRepro;
  const longerFinding = { ...finding, repro: { ...finding.repro, reportedFrom, accountId } };
  const longerResult = await replayOnce(openTarget, { ...request, finding: longerFinding, actions });
  return longerResult.outcome === 'reproduced' ? { result: longerResult, longerRepro } : { result };
}

async function replayOnce(openTarget: OpenTarget, request: ReplayRequest): Promise<ReplayResult> {
  const { finding, targetUrl, localOnly, instructions, blockedPaths, signInState, signal } = request;
  const tab = await openTarget({
    targetUrl,
    viewport: finding.viewport,
    localOnly,
    instructions,
    blockedPaths,
    signInState,
    isReplay: true,
  });
  const closeTab = () => void tab.close();
  signal.addEventListener('abort', closeTab, { once: true });
  try {
    return await replayActions(tab, request);
  } catch (error) {
    if (signal.aborted) return { outcome: 'unclear', reason: 'Verification stopped.' };
    if (tab.page.isClosed()) throw Error('Browser closed during verification', { cause: error });
    const firstLine = String(error).split('\n')[0]!;
    const message = tab.mask.maskText(firstLine).slice(0, 250);
    if (firstLine.includes('page.goto: net::ERR_')) throw Error(message, { cause: error });
    return { outcome: 'unclear', reason: message };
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
    if (index === reportedFrom) loggedBefore = { network: tab.logs.network.length, console: tab.logs.console.length };
    try {
      const keyPresses = await tab.act(action, undefined, observeChecks);
      if (keyPresses?.missedControl) throw Error(`Focus did not reach "${keyPresses.missedControl}".`);
    } catch (error) {
      throw Error(`Step ${index + 1} of ${actions.length}, ${describeAction(action)}: ${explainFailure(error)}`, {
        cause: error,
      });
    }
  }
  // Data of an earlier replay may show the bug from the start. The actions then add to it, on the same page.
  const haveActionsAddedMatch = async () => {
    const before = firstCounts.get(pagePath(tab.page.url()));
    return !!before && (await countAllMatches(tab, checks)).some((count, index) => count > before[index]!);
  };
  if (await doChecksHoldAtEnd(tab, checks, readLogs))
    return wereChecksFalse || (await haveActionsAddedMatch())
      ? { outcome: 'reproduced' }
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

function describeAction(action: ReplayAction) {
  if (action.do === 'goto') return 'open ' + action.path;
  const name = 'target' in action && action.target?.name;
  return name ? `${action.do} "${name}"` : action.do;
}

function explainFailure(error: unknown) {
  const [firstLine = ''] = String(error).split('\n');
  return /^TimeoutError.*exceeded/.test(firstLine) ? 'it was not there or did not react.' : firstLine;
}
