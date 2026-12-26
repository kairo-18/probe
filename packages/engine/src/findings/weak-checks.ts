import type { BugCheck, ReplayAction } from '@probe/contract';

const GENERATED_ID = /\b[A-Z]{2,}[-_]?\d{4,}\b|\b[0-9a-f]{8}-[0-9a-f-]{20,}\b/;

/** Why these checks could not tell the bug from correct behaviour, or null. */
export function explainWeakChecks(checks: BugCheck[], actions: ReplayAction[]) {
  if (checks.every((check) => check.type === 'urlMatches'))
    return 'Reaching a page does not prove the defect. Add a check for the wrong value or missing message itself, on the page that shows it.';

  const enteredValues = actions.filter(isValueEntry).map((action) => action.value);
  if (endsWithValueEntry(actions) && checks.every((check) => readsBackEnteredValue(check, enteredValues)))
    return 'Your check only reads back what you typed. Submit it and check the consequence.';

  const generatedId = findGeneratedId(checks, enteredValues);
  if (generatedId)
    return `"${generatedId}" looks generated and will differ on every replay. Check something stable, such as requestCount or elementCount.`;
  return null;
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
