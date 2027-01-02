import type { Locator as PageElement, Page } from 'playwright-core';
import type { BugCheck } from '@probe/contract';
import { hasBrokenImage } from './broken-images.ts';
import { findCoveringElement, locate, scrollsSideways } from './elements.ts';
import type { ActivityLogs } from './page-activity.ts';

type CheckOf<T extends BugCheck['type']> = Extract<BugCheck, { type: T }>;

const MAX_SHOWN_TEXTS = 6;
const MAX_SHOWN_TEXT_LENGTH = 60;

/** True when the bug the check describes is present right now. */
export async function isCheckTrue(page: Page, check: BugCheck, logs: ActivityLogs): Promise<boolean> {
  switch (check.type) {
    case 'textVisible':
      return pageContainsText(page, check.text);
    case 'textAbsent':
      return !(await pageContainsText(page, check.text));
    case 'urlMatches':
      return addressMatches(page.url(), check.pattern);
    case 'blankPage':
      return isPageBlank(page);
    case 'horizontalOverflow':
      return scrollsSideways(page);
    case 'brokenImage':
      return hasBrokenImage(page, check);
    case 'consoleError':
      return logs.console.some((entry) => entry.level === 'error' && entry.message.includes(check.includes));
    case 'requestCount':
      return requestsMatching(check, logs).length >= check.min;
    case 'requestStatus':
      return requestsMatching(check, logs).at(-1)?.status === check.status;
    case 'elementCovered':
      return !!(await findCoveringElement(locate(page, check.target)).catch(() => null));
    case 'elementCount':
      return elementCountInRange(page, check);
    case 'elementState':
      return elementHasState(page, check);
    case 'elementText':
      return elementTextMatches(page, check);
  }
}

export async function areAllChecksTrue(page: Page, checks: BugCheck[], logs: ActivityLogs) {
  for (const check of checks) if (!(await isCheckTrue(page, check, logs))) return false;
  return checks.length > 0;
}

/** How often the page shows what the check looks for. 0 for checks that cannot be counted. */
export async function countMatches(page: Page, check: BugCheck): Promise<number> {
  if (check.type === 'textVisible') return (await readPageText(page)).split(check.text).length - 1;
  if (check.type === 'elementText') return (await findMatchingTexts(page, check)).length;
  if (check.type === 'elementCount' && check.max === undefined) return locate(page, check.target).count();
  return 0;
}

/**
 * For a refused report: which checks fail right now, and what would hold instead. Null when all hold.
 * `textAfterLastAction` is what the page said when the last action was over: a message may have faded since, faster than
 * a model answers. A replay looks right after its last action, so it sees the message if there is one.
 */
export async function explainFalseChecks(
  page: Page,
  checks: BugCheck[],
  logs: ActivityLogs,
  textAfterLastAction: string,
) {
  const explanations: string[] = [];
  for (const check of checks) {
    if (check.type === 'textVisible' && textAfterLastAction.includes(check.text)) continue;
    if (await isCheckTrue(page, check, logs)) continue;
    const hint = await suggestCorrection(page, check, logs, textAfterLastAction);
    explanations.push(`This check is false: ${JSON.stringify(check)}.${hint}`);
  }
  if (!explanations.length) return null;
  return explanations.join('\n') + '\nFix the checks and call report_bug again.';
}

async function suggestCorrection(page: Page, check: BugCheck, logs: ActivityLogs, textAfterLastAction: string) {
  switch (check.type) {
    case 'textVisible':
      if (logs.console.some((entry) => entry.message.includes(check.text)))
        return ' That text is in the console, not on the page: use {"type":"consoleError","includes":"..."}.';
      if (await isPageBlank(page)) return ' The page is blank: use {"type":"blankPage"}.';
      if (await isFieldValue(page, check.text))
        return ' That is the value of a field, which is not page text: leave this check out, or use elementText on the field.';
      return ' Copy visible text exactly from read_page.';
    case 'elementText':
      return suggestTextCorrection(page, check, textAfterLastAction);
    case 'requestCount':
    case 'requestStatus':
      return ` Seen since from_step: ${describeRecentRequests(logs)}.`;
    default:
      return '';
  }
}

async function suggestTextCorrection(page: Page, check: CheckOf<'elementText'>, textAfterLastAction: string) {
  const expected = check.equals || check.includes || '';
  const hasFaded = textAfterLastAction.includes(expected) && !(await pageContainsText(page, expected));
  if (hasFaded)
    return ` That text was shown after the last action: use ${JSON.stringify({ type: 'textVisible', text: expected })}.`;
  const texts = await readElementTexts(locate(page, check.target));
  const count = texts.length;
  if (!count) return ' No element matches.';
  const shownTexts = texts
    .slice(0, MAX_SHOWN_TEXTS)
    .map((text) => JSON.stringify(text.slice(0, MAX_SHOWN_TEXT_LENGTH)))
    .join(', ');
  return count === 1 ? ` Its text is ${shownTexts}.` : ` ${count} elements match, with the texts ${shownTexts}.`;
}

function describeRecentRequests(logs: ActivityLogs) {
  const requests = logs.network.filter((request) => !/\.(js|css)$/.test(request.path)).slice(-5);
  return requests.map(({ method, path, status }) => `${method} ${path} ${status}`).join(', ') || 'none';
}

async function pageContainsText(page: Page, text: string) {
  return (await readPageText(page)).includes(text);
}

/** Everything a visitor can read, as text checks see it. */
export function readPageText(page: Page) {
  return page.locator('body').innerText();
}

function isPageBlank(page: Page) {
  return page.evaluate(
    () => !(document.body?.innerText ?? '').trim() && !document.querySelector('input,button,img,canvas,video'),
  );
}

/** Supports a plain part of the address, or `^`, `$` and `.*`. Not a full regular expression, which a page could abuse. */
function addressMatches(url: string, pattern: string) {
  if (/[(){}+|]/.test(pattern)) throw Error('Use a path substring or simple ^path.*$ pattern');
  const { protocol, host } = new URL(url);
  const address = url.slice(`${protocol}//${host}`.length);
  const literals = pattern
    .replace(/^\^|\$$/g, '')
    .replace(/\\([/?])/g, '$1')
    .split('.*');
  if (literals.length === 1 && pattern.startsWith('^') && pattern.endsWith('$')) return address === literals[0];
  if (!containsInOrder(address, literals)) return false;
  if (pattern.startsWith('^') && !address.startsWith(literals[0]!)) return false;
  return !pattern.endsWith('$') || address.endsWith(literals.at(-1)!);
}

function containsInOrder(text: string, parts: string[]) {
  let position = 0;
  for (const part of parts) {
    const index = text.indexOf(part, position);
    if (index < 0) return false;
    position = index + part.length;
  }
  return true;
}

function requestsMatching(check: CheckOf<'requestCount' | 'requestStatus'>, logs: ActivityLogs) {
  const method = check.method.toUpperCase();
  return logs.network.filter((request) => request.method === method && pathMatches(check.path, request.path));
}

/** `*` in the pattern stands for one path segment. */
function pathMatches(pattern: string, path: string) {
  const expected = pattern.split('/');
  const actual = path.split('/');
  if (actual.length !== expected.length) return false;
  return expected.every((segment, index) => segment === actual[index] || (segment === '*' && !!actual[index]));
}

async function elementCountInRange(page: Page, { target, min = 0, max = Infinity }: CheckOf<'elementCount'>) {
  const count = await locate(page, target).count();
  return count >= min && count <= max;
}

/** Several elements may match, for example rows with the same value: one with the state is enough, but none may be visible to be hidden. */
async function elementHasState(page: Page, { target, state }: CheckOf<'elementState'>) {
  const visibleElements = await locate(page, target).filter({ visible: true }).all();
  if (state === 'hidden') return !visibleElements.length;
  if (state === 'visible') return visibleElements.length > 0;
  for (const element of visibleElements) if ((await element.isEnabled()) === (state === 'enabled')) return true;
  return false;
}

/** True when one of the matching elements has the text. */
async function elementTextMatches(page: Page, check: CheckOf<'elementText'>) {
  return (await findMatchingTexts(page, check)).length > 0;
}

async function findMatchingTexts(page: Page, { target, equals, includes }: CheckOf<'elementText'>) {
  const texts = await readElementTexts(locate(page, target));
  return texts.filter(
    (text) => (equals === undefined || text === equals) && (includes === undefined || text.includes(includes)),
  );
}

/** Of each element: the value of a field, or the text of another element. */
function readElementTexts(elements: PageElement) {
  return elements.evaluateAll((nodes) =>
    nodes.map((node) => {
      const isField =
        node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement;
      return isField ? node.value : node.textContent?.trim() || '';
    }),
  );
}

function isFieldValue(page: Page, text: string) {
  return page
    .locator('input:not([type=password]),textarea')
    .evaluateAll((fields, value) => fields.some((field) => (field as HTMLInputElement).value.includes(value)), text);
}
