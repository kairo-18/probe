import { isDeepStrictEqual } from 'node:util';
import type { LongerRepro } from './replay-verification.ts';
import type { BugCheck, Finding, ReplayAction } from '@probe/contract';
import type { BrowserTab } from '../browser/browser-tab.ts';
import { areAllChecksTrue } from '../browser/bug-checks.ts';
import { pagePath } from '../exploration/page-identity.ts';

/** Observe up to three earlier stopping points in the planned runs. Never issue another action or open another tab. */
export function shorterReplay(tab: BrowserTab, finding: Finding, actions: ReplayAction[], checks: BugCheck[]) {
  let remaining = 3;
  const lengths: number[] = [];
  // Coverage checks scroll the page. Log and absence checks can hold just because the journey is unfinished.
  const canInspect =
    !tab.isSlowToReact &&
    !finding.repro.accountId &&
    checks.every(
      (check) =>
        ['textVisible', 'elementText', 'horizontalOverflow', 'elementCount', 'elementState'].includes(check.type) &&
        (check.type !== 'elementCount' || !!check.min) &&
        (check.type !== 'elementState' || check.state !== 'hidden'),
    );
  async function observe(index: number) {
    if (!canInspect || !remaining || index <= (finding.repro.reportedFrom ?? 0)) return;
    const next = actions[index]!;
    // A burst of interactions, including repeated keys and double clicks, must stay together.
    if (next.do !== 'waitFor' && next.do !== 'scrollTo' && (next.readyWithinMs ?? 0) < 1000) return;
    if (pagePath(tab.page.url()) !== finding.path) return;
    remaining--;
    if (await areAllChecksTrue(tab.page, checks, tab.logs)) lengths.push(index);
  }
  // The reported suffix has already run in a clean tab. Never replay discarded exploration just to compare.
  function confirmedLengths(longer?: LongerRepro) {
    if (pagePath(tab.page.url()) !== finding.path) return [];
    if (
      longer &&
      longer.reportedFrom > 0 &&
      !finding.repro.reportedFrom &&
      actions[0]?.do === 'goto' &&
      isDeepStrictEqual(longer.actions.slice(longer.reportedFrom), actions)
    )
      lengths.push(actions.length);
    return lengths;
  }
  return { confirmedLengths, observe };
}

/** Describe only stored actions. Values, selectors and URL parameters never enter the summary. */
export function shorterSteps(actions: ReplayAction[], length: number) {
  return actions.slice(0, length).map((action) => {
    const label = 'target' in action && action.target?.name;
    const control = label ? ' “' + label.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 60) + '”' : '';
    if (action.do === 'goto')
      return (
        'Open ' +
        action.path
          .split(/[?#]/)[0]!
          .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
          .slice(0, 100)
      );
    if (action.do === 'press') return 'Press ' + action.key + (action.times ? ' × ' + action.times : '') + control;
    if (action.do === 'waitFor') return 'Wait for the recorded text';
    return action.do + control;
  });
}
