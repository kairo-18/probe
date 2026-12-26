import type { Locator as PageElement, Page } from 'playwright-core';

/** For options that the page adds a moment after the list itself. */
const OPTIONS_APPEAR_MS = 400;
/** For a list with nothing to choose from yet: it is still loading. */
const LIST_LOADS_MS = 2000;
const POLL_INTERVAL_MS = 50;
const MAX_OPTIONS_IN_MESSAGE = 8;
const MAX_OPTION_LENGTH = 40;

export interface OptionChoice {
  page: Page;
  element: PageElement;
  /** Label or value. A custom dropdown has labels only. */
  option: string;
  /** Throws when the option must not be used. */
  assertAllowed: (optionName: string) => void;
}

/**
 * Chooses from a <select> or a custom dropdown, as a visitor would.
 * When that is not possible the error says what can be chosen instead, so that the tester need not guess again.
 */
export async function chooseOption(choice: OptionChoice) {
  const kind = await readDropdownKind(choice.element);
  if (kind === 'native') return chooseNativeOption(choice);
  if (kind === 'other') throw Error('Not a dropdown. Use click or type for this control.');
  if (kind === 'closed') await choice.element.click();
  return chooseCustomOption(choice);
}

/** Only what announces a list is clicked open: clicking any other button could submit or navigate. */
function readDropdownKind(element: PageElement) {
  return element.evaluate((node) => {
    const control = node instanceof HTMLLabelElement ? (node.control ?? node) : node;
    if (control instanceof HTMLSelectElement) return 'native';
    const role = control.getAttribute('role');
    if (role === 'listbox') return 'open';
    if (role !== 'combobox' && control.getAttribute('aria-haspopup') !== 'listbox') return 'other';
    return control.getAttribute('aria-expanded') === 'true' ? 'open' : 'closed';
  });
}

// ---------- <select> ----------

async function chooseNativeOption({ element, option }: OptionChoice) {
  const { match, options } = await findNativeOption(element, option);
  if (!match) throw Error(describeMissingOption(option, options));
  if (match.isDisabled) throw Error(`Option "${option}" is disabled.`);
  await element.selectOption({ index: match.index });
}

async function findNativeOption(element: PageElement, option: string) {
  const startedAt = Date.now();
  for (;;) {
    const options = await readNativeOptions(element);
    const match = options.find(({ value }) => value === option) ?? options.find(({ label }) => label === option.trim());
    const isLoading = options.filter(({ isDisabled }) => !isDisabled).length <= 1;
    const waited = Date.now() - startedAt;
    if (match || waited >= (isLoading ? LIST_LOADS_MS : OPTIONS_APPEAR_MS))
      return { match, options: options.map(({ label }) => label) };
    await element.page().waitForTimeout(POLL_INTERVAL_MS);
  }
}

function readNativeOptions(element: PageElement) {
  return element.evaluate((node) => {
    const select = (node instanceof HTMLLabelElement ? node.control : node) as HTMLSelectElement;
    return [...select.options].map(({ index, value, label, disabled, parentElement }) => ({
      index,
      value,
      label: label.trim().replace(/\s+/g, ' '),
      isDisabled: disabled || (parentElement instanceof HTMLOptGroupElement && parentElement.disabled),
    }));
  });
}

// ---------- custom dropdown ----------

async function chooseCustomOption({ page, element, option, assertAllowed }: OptionChoice) {
  const options = await findOpenOptions(page, element);
  const hasOpened = await options
    .first()
    .waitFor({ state: 'visible', timeout: LIST_LOADS_MS / 2 })
    .then(() => true)
    .catch(() => false);
  if (!hasOpened) throw Error('No options appeared. Click the control and choose from what opens.');

  const matches = options.and(page.getByRole('option', { name: option.trim(), exact: true }));
  await matches
    .first()
    .waitFor({ state: 'visible', timeout: OPTIONS_APPEAR_MS })
    .catch(() => {});
  const matchCount = await matches.count();
  if (!matchCount) throw Error(describeMissingOption(option, await options.allInnerTexts()));
  if (matchCount > 1) throw Error(`${matchCount} options are called "${option}". Click the right one by its ref.`);
  assertAllowed(option);
  await matches.click();
}

/** Looks only in the list that belongs to the control, when the page says which one that is. */
async function findOpenOptions(page: Page, element: PageElement) {
  if ((await element.getAttribute('role')) === 'listbox') return element.getByRole('option').filter({ visible: true });
  const listId = await element.evaluate((node) => {
    const id = node.getAttribute('aria-controls') || node.getAttribute('aria-owns') || '';
    return document.getElementById(id) ? id : '';
  });
  const list = listId ? page.locator(`[id=${JSON.stringify(listId)}]`) : page.locator('body');
  return list.getByRole('option').filter({ visible: true });
}

function describeMissingOption(option: string, options: string[]) {
  const names = options.map((name) => name.trim().replace(/\s+/g, ' ').slice(0, MAX_OPTION_LENGTH)).filter(Boolean);
  const others = names.length - MAX_OPTIONS_IN_MESSAGE;
  const listed = names.slice(0, MAX_OPTIONS_IN_MESSAGE).join(' | ') + (others > 0 ? ` | and ${others} more` : '');
  return `No option "${option.slice(0, MAX_OPTION_LENGTH)}". Options: ${listed || 'none'}`;
}
