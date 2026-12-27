import type { Browser } from 'playwright-core';
import type { BugCheck, Finding, ReplayAction } from '@probe/contract';
import { areAllChecksTrue } from '../browser/bug-checks.ts';
import type { BrowserState } from '../browser/browser-state.ts';
import { type BrowserTab, openTab } from '../browser/browser-tab.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';

/** Checks that may be true from the first load. The others must be seen to change during the replay. */
const MAY_HOLD_FROM_START: BugCheck['type'][] = [
  'elementCovered',
  'horizontalOverflow',
  'consoleError',
  'requestStatus',
];

/** 'absent' = every step ran and the bug did not show. 'unclear' = the replay could not tell. */
type ReplayResult = { outcome: 'reproduced' } | { outcome: 'absent' | 'unclear'; reason: string };

export interface ReplayRequest {
  finding: Finding;
  regression?: { expectedText: string; passed: boolean };
  targetUrl: string;
  localOnly: boolean;
  instructions: string;
  /** The saved sign-in, when the session used it. */
  signInState?: BrowserState;
  /** With the values as typed: the copy stored in the finding is masked. */
  actions: ReplayAction[];
  /** Called whenever the finding's verification progress changes. */
  onProgress: () => void;
  signal: AbortSignal;
}

/** Replays a finding from a clean browser as often as planned, without a model, and records the verdict on it. */
export async function verifyByReplay(browser: Browser, request: ReplayRequest) {
  const { finding, targetUrl, localOnly, onProgress, signal } = request;
  await assertUrlInScope(targetUrl, localOnly);

  const { replays } = finding;
  let absentCount = 0;
  for (let replay = 0; replay < replays.planned && !signal.aborted; replay++) {
    const result = await replayOnce(browser, request);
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
  if (finding.wasVerified && absentCount === replays.planned) finding.verification = 'No longer reproduces';
  if (signal.aborted) {
    finding.verification = 'Interrupted';
    finding.verificationNote = 'Verification stopped.';
    finding.runsText = `${replays.completed} of ${replays.planned} completed`;
  }
  onProgress();
  return finding;
}

async function replayOnce(browser: Browser, request: ReplayRequest): Promise<ReplayResult> {
  const { finding, targetUrl, localOnly, instructions, signInState, signal } = request;
  const tab = await openTab(browser, {
    targetUrl,
    viewport: finding.viewport,
    localOnly,
    instructions,
    signInState,
    isReplay: true,
  });
  const closeTab = () => void tab.close();
  signal.addEventListener('abort', closeTab, { once: true });
  try {
    return await replayActions(tab, request);
  } catch (error) {
    if (signal.aborted) return { outcome: 'unclear', reason: 'Verification stopped.' };
    if (!browser.isConnected() || tab.page.isClosed())
      throw Error('Browser closed during verification', { cause: error });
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
async function replayActions(
  tab: BrowserTab,
  { finding, actions, signal, regression }: ReplayRequest,
): Promise<ReplayResult> {
  const { checks } = finding.repro;
  let wereChecksFalse = checks.every((check) => MAY_HOLD_FROM_START.includes(check.type));
  const observeChecks = async () => {
    if (!wereChecksFalse) wereChecksFalse = !(await areAllChecksTrue(tab.page, checks, tab.logs));
  };
  for (const [index, action] of actions.entries()) {
    signal.throwIfAborted();
    const hasEntryPageLoaded = index > 0;
    if (hasEntryPageLoaded) await observeChecks();
    const keyPresses = await tab.act(action, undefined, observeChecks);
    if (keyPresses?.missedControl) throw Error(`Focus did not reach "${keyPresses.missedControl}".`);
  }
  if (await areAllChecksTrue(tab.page, checks, tab.logs))
    return wereChecksFalse
      ? { outcome: 'reproduced' }
      : { outcome: 'unclear', reason: 'Checks already held on entry and never became false.' };
  if (regression) {
    regression.passed =
      (await tab.page.getByText(regression.expectedText, { exact: true }).filter({ visible: true }).count()) > 0;
    if (!regression.passed) return { outcome: 'absent', reason: 'Expected text was not visible after replay.' };
  }
  return { outcome: 'absent', reason: 'The final checks did not hold.' };
}
