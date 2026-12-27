import type { BugCheck, ReplayAction } from '@probe/contract';

const GENERATED_ID = /\b[A-Z]{2,}[-_]?\d{4,}\b|\b[0-9a-f]{8}-[0-9a-f-]{20,}\b/;

/**
 * Why these checks could not tell the bug from correct behaviour, or null.
 * `textBeforeLastAction` is what the page said before the action that is meant to show the bug.
 */
export function explainWeakChecks(checks: BugCheck[], actions: ReplayAction[], textBeforeLastAction: string) {
  if (checks.every((check) => check.type === 'urlMatches'))
    return 'Reaching a page does not prove the defect. Add a check for the wrong value or missing message itself, on the page that shows it.';

  const enteredValues = actions.filter(isValueEntry).map((action) => action.value);
  const readsBack = (check: BugCheck) => endsWithValueEntry(actions) && readsBackEnteredValue(check, enteredValues);
  if (checks.every(readsBack)) return 'Your check only reads back what you typed. Submit it and check the consequence.';

  const wasThereBefore = (check: BugCheck) => check.type === 'textVisible' && textBeforeLastAction.includes(check.text);
  if (checks.every((check) => readsBack(check) || wasThereBefore(check) || check.type === 'urlMatches'))
    return 'Your checks hold without the defect: that text was on the page before your last action. Check what the action got wrong, such as the value that should have changed, right after the action. If the app did what it should, do not report it.';

  const generatedId = findGeneratedId(checks, enteredValues);
  if (generatedId)
    return `"${generatedId}" looks generated and will differ on every replay. Check something stable, such as requestCount or elementCount.`;
  return null;
}

/**
 * True when the checks say no more than which page this is: its address, its headings, and what it does not say.
 * That can be the defect, as with an error page. More often the wrong value was on the page before.
 */
export function onlyNamesPage(checks: BugCheck[], headings: string[]) {
  const isHeading = (text: string) => headings.some((heading) => heading.includes(text));
  return checks.every(
    (check) =>
      check.type === 'urlMatches' ||
      check.type === 'textAbsent' ||
      (check.type === 'textVisible' && isHeading(check.text)),
  );
}

type ValueEntry = Extract<ReplayAction, { do: 'fill' | 'select' }>;

function isValueEntry(action: ReplayAction): action is ValueEntry {
  return action.do === 'fill' || action.do === 'select';
}

function endsWithValueEntry(actions: ReplayAction[]) {
  const lastAction = actions.at(-1);
  return !!lastAction && isValueEntry(lastAction);
}

function readsBackEnteredValue(check: BugCheck, enteredValues: string[]) {
  return check.type === 'elementText' && enteredValues.includes(expectedText(check));
}

function findGeneratedId(checks: BugCheck[], enteredValues: string[]) {
  for (const check of checks) {
    const id = expectedText(check).match(GENERATED_ID)?.[0];
    if (id && !enteredValues.some((value) => value.includes(id))) return id;
  }
  return null;
}

function expectedText(check: BugCheck) {
  if (check.type === 'textVisible') return check.text;
  if (check.type === 'elementText') return check.equals ?? check.includes ?? '';
  return '';
}
