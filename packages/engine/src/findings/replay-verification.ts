import type { Browser } from 'playwright-core';
import type { BugCheck, Finding, ReplayAction } from '@probe/contract';
import { areAllChecksTrue } from '../browser/bug-checks.ts';
import type { BrowserState } from '../browser/browser-state.ts';
import type { ActivityLogs } from '../browser/page-activity.ts';
import { type BrowserTab, openTab } from '../browser/browser-tab.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';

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
}

export interface ReplayRequest {
  finding: Finding;
  regression?: { expectedText: string; passed: boolean };
  targetUrl: string;
  localOnly: boolean;
  instructions: string;
  /** Paths of the site that may not be loaded. */
  blockedPaths?: string[];
  /** The saved sign-in, when the session used it. */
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
export async function verifyByReplay(browser: Browser, request: ReplayRequest) {
  const { finding, targetUrl, localOnly, onProgress, signal } = request;
  await assertUrlInScope(targetUrl, localOnly);

  const { replays } = finding;
  const first = await replayFirst(browser, request);
  if (first.longerRepro) {
    finding.repro.actions = first.longerRepro.maskedActions;
    finding.repro.reportedFrom = first.longerRepro.reportedFrom;
  }
  const actions = first.longerRepro?.actions ?? request.actions;
  for (let replay = 0; replay < replays.planned && !signal.aborted; replay++) {
    const failure = replay === 0 ? first.failure : await replayOnce(browser, { ...request, actions });
    if (signal.aborted) break;
    if (failure) finding.verificationNote = failure;
    else replays.reproduced++;
    replays.completed++;
    finding.runsText = `${replays.reproduced} of ${replays.planned} replays`;
    onProgress();
  }

  finding.verification = replays.reproduced === replays.planned ? 'Verified' : 'Not verified';
  if (finding.verification === 'Verified') finding.verifiedAt ??= Date.now();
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
async function replayFirst(browser: Browser, request: ReplayRequest) {
  const { finding, longerRepro, signal } = request;
  const failure = await replayOnce(browser, request);
  const mayNeedMoreSteps = failure !== null && failure !== NEVER_FALSE && !signal.aborted;
  if (!longerRepro || !mayNeedMoreSteps) return { failure };
  const { actions, reportedFrom } = longerRepro;
  const longerFinding = { ...finding, repro: { ...finding.repro, reportedFrom } };
  const longerFailure = await replayOnce(browser, { ...request, finding: longerFinding, actions });
  return longerFailure === null ? { failure: null, longerRepro } : { failure };
}

/** Returns why the bug did not reproduce, or null when it did. */
async function replayOnce(browser: Browser, request: ReplayRequest): Promise<string | null> {
  const { finding, targetUrl, localOnly, instructions, blockedPaths, signInState, signal } = request;
  const tab = await openTab(browser, {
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
    if (signal.aborted) return 'Verification stopped.';
    if (!browser.isConnected() || tab.page.isClosed())
      throw Error('Browser closed during verification', { cause: error });
    const firstLine = String(error).split('\n')[0]!;
    const message = tab.mask.maskText(firstLine).slice(0, 250);
    if (firstLine.includes('page.goto: net::ERR_')) throw Error(message, { cause: error });
    return message;
  } finally {
    signal.removeEventListener('abort', closeTab);
    await tab.close();
  }
}

/** The checks must be false at some point after the entry page loads, or they do not depend on the actions. */
async function replayActions(tab: BrowserTab, { finding, actions, signal, regression }: ReplayRequest) {
  const { checks, reportedFrom = 0 } = finding.repro;
  let loggedBefore = { network: 0, console: 0 };
  const readLogs = (): ActivityLogs => ({
    network: tab.logs.network.slice(loggedBefore.network),
    console: tab.logs.console.slice(loggedBefore.console),
  });
  let wereChecksFalse = checks.every((check) => MAY_HOLD_FROM_START.includes(check.type));
  const observeChecks = async () => {
    if (wereChecksFalse) return;
    // On another page a check can fit several elements. That does not show that it was false.
    wereChecksFalse = !(await areAllChecksTrue(tab.page, checks, readLogs()).catch(() => true));
  };
  for (const [index, action] of actions.entries()) {
    signal.throwIfAborted();
    const hasEntryPageLoaded = index > 0;
    if (hasEntryPageLoaded) await observeChecks();
    if (index === reportedFrom) loggedBefore = { network: tab.logs.network.length, console: tab.logs.console.length };
    const keyPresses = await tab.act(action, undefined, observeChecks);
    if (keyPresses?.missedControl) throw Error(`Focus did not reach "${keyPresses.missedControl}".`);
  }
  if (await areAllChecksTrue(tab.page, checks, readLogs())) return wereChecksFalse ? null : NEVER_FALSE;
  if (regression) {
    regression.passed =
      (await tab.page.getByText(regression.expectedText, { exact: true }).filter({ visible: true }).count()) > 0;
    if (!regression.passed) return 'Expected text was not visible after replay.';
  }
  return 'The final checks did not hold.';
}
