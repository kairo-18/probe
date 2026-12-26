import type { Frame, Locator as PageElement } from 'playwright-core';
import type { Locator, ReplayAction } from '@probe/contract';
import { readAccessibleName } from './accessible-name.ts';

/** For options that the page adds a moment after the list itself. */
const OPTIONS_APPEAR_MS = 400;
/** For a list with nothing to choose from yet, and for replays: there the option is known to have existed. */
const LIST_LOADS_MS = 2000;
const POLL_INTERVAL_MS = 50;
const MAX_OPTIONS_IN_MESSAGE = 8;
/** Together they must fit into the message of a failed step. */
const MAX_OPTIONS_LENGTH = 160;
const MAX_OPTION_LENGTH = 80;

export interface OptionChoice {
  element: PageElement;
  /** Finds the control again in a replay. */
  target: Locator;
  /** Label or value. A custom dropdown has labels only. */
  option: string;
  /** A tester hears of a missing option at once and can try again. A replay can not, so it waits. */
  isReplay: boolean;
  /** Throws when the option must not be used. */
  assertAllowed: (optionElement: PageElement) => Promise<void>;
  maskText: (text: string) => string;
}

/** The choice failed after the dropdown was opened. A replay needs that click for whatever the tester does next. */
export class DropdownLeftOpenError extends Error {
  readonly openingClick: ReplayAction;

  constructor(cause: unknown, target: Locator) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.openingClick = { do: 'click', target };
  }
}

/**
 * Chooses from a <select> or a custom dropdown, as a visitor would.
 * When that is not possible the error says what can be chosen instead, so that the tester need not guess again.
 */
export async function chooseOption(choice: OptionChoice) {
  const kind = await readDropdownKind(choice.element);
  if (kind === 'native') return chooseNativeOption(choice);
  if (kind === 'other') throw Error('Not a dropdown. Use click or type for this control.');

  const dropdown = await openDropdown(choice.element, kind);
  try {
    await chooseCustomOption(choice, dropdown);
  } catch (error) {
    throw dropdown.wasClickedOpen ? new DropdownLeftOpenError(error, choice.target) : error;
  }
}

/** Only what announces a list is clicked open: clicking any other button could submit or navigate. */
function readDropdownKind(element: PageElement) {
  return element.evaluate((node) => {
    const control = node instanceof HTMLLabelElement ? (node.control ?? node) : node;
    if (control instanceof HTMLSelectElement) return 'native';
    const role = control.getAttribute('role');
    if (role === 'listbox') return 'listbox';
    if (role !== 'combobox' && control.getAttribute('aria-haspopup') !== 'listbox') return 'other';
    const isExpanded = control.getAttribute('aria-expanded');
    if (isExpanded === null) return 'unknown';
    return isExpanded === 'true' ? 'open' : 'closed';
  });
}

// ---------- <select> ----------

async function chooseNativeOption(choice: OptionChoice) {
  const { select, match } = await findNativeOption(choice);
  if (select.isDisabled) throw Error('This dropdown is disabled.');
  const labels = select.options.map(({ label }) => label);
  if (!match) throw Error(describeMissingOption(choice, labels, labels.length));
  if (match.isDisabled) throw Error(`Option "${choice.option}" is disabled.`);
  // All three must still fit: the page can replace the options at any time.
  const { index, value, label } = match;
  await choice.element.selectOption({ index, value, label });
}

async function findNativeOption({ element, option, isReplay }: OptionChoice) {
  const startedAt = Date.now();
  for (;;) {
    const select = await readNativeSelect(element);
    // Labels first: they are what the tester sees. Another option can have the same text as its value.
    const match =
      select.options.find(({ label }) => label && label === normalizeSpaces(option)) ??
      select.options.find(({ value }) => value === option);
    const isLoading = select.isDisabled || select.options.filter(({ isDisabled }) => !isDisabled).length <= 1;
    const waitMs = isLoading || isReplay ? LIST_LOADS_MS : OPTIONS_APPEAR_MS;
    if ((match && !select.isDisabled) || Date.now() - startedAt >= waitMs) return { select, match };
    await element.page().waitForTimeout(POLL_INTERVAL_MS);
  }
}

function readNativeSelect(element: PageElement) {
  return element.evaluate((node) => {
    const select = (node instanceof HTMLLabelElement ? node.control : node) as HTMLSelectElement;
    const options = [...select.options].map(({ index, value, label, disabled, parentElement }) => ({
      index,
      value,
      label: label.trim().replace(/\s+/g, ' '),
      isDisabled: disabled || (parentElement instanceof HTMLOptGroupElement && parentElement.disabled),
    }));
    return { isDisabled: select.matches(':disabled'), options };
  });
}

// ---------- custom dropdown ----------

interface OpenDropdown {
  /** The frame of the control: its list is there, not in the page around it. */
  frame: Frame;
  element: PageElement;
  isListbox: boolean;
  wasClickedOpen: boolean;
  /** Options of something else were in view already. */
  hasOtherOptions: boolean;
}

async function openDropdown(element: PageElement, kind: 'listbox' | 'open' | 'closed' | 'unknown') {
  const frame = (await (await element.elementHandle()).ownerFrame())!;
  const dropdown: OpenDropdown = {
    frame,
    element,
    isListbox: kind === 'listbox',
    wasClickedOpen: false,
    hasOtherOptions: false,
  };
  if (kind === 'listbox' || kind === 'open') return dropdown;
  if (kind === 'unknown' && (await isNamedListOpen(dropdown))) return dropdown;

  const countBefore = await visibleOptions(frame).count();
  await element.click();
  if (kind === 'unknown' && countBefore && (await hasClickClosedList(dropdown, countBefore))) {
    await element.click();
    return dropdown;
  }
  return { ...dropdown, wasClickedOpen: true, hasOtherOptions: countBefore > 0 };
}

async function isNamedListOpen({ frame, element }: OpenDropdown) {
  const list = await findNamedList(frame, element);
  return !!list && (await visibleOptions(list).count()) > 0;
}

/** A control that does not tell its state shows it here: options that its click takes away were its own. */
async function hasClickClosedList({ frame, element }: OpenDropdown, countBefore: number) {
  const deadline = Date.now() + OPTIONS_APPEAR_MS;
  while (Date.now() < deadline && !(await findNamedList(frame, element))) {
    if ((await visibleOptions(frame).count()) < countBefore) return true;
    await frame.waitForTimeout(POLL_INTERVAL_MS);
  }
  return false;
}

async function chooseCustomOption(choice: OptionChoice, dropdown: OpenDropdown) {
  const { option, assertAllowed } = choice;
  const { options, match } = await findCustomOption(choice, dropdown);
  if (!options) throw Error('The page does not say which list belongs to this control. Click the option by its ref.');
  const optionCount = await options.count();
  if (!optionCount) throw Error('No options appeared. Read the page and choose from what opened.');
  const matchCount = await match!.count();
  if (!matchCount) throw Error(describeMissingOption(choice, await readOptionNames(options), optionCount));
  if (matchCount > 1) throw Error(`${matchCount} options are called "${option}". Click the right one by its ref.`);
  if (await match!.isDisabled()) throw Error(`Option "${option}" is disabled.`);
  await assertAllowed(match!);
  if (!(await isChosenInMultiSelect(match!))) await match!.click();
}

/** Waits for the option, and looks the list up again each time: some pages add or name it a moment after opening. */
async function findCustomOption({ option, isReplay }: OptionChoice, dropdown: OpenDropdown) {
  const namedOptions = dropdown.frame.getByRole('option', { name: option.trim(), exact: true });
  const startedAt = Date.now();
  let hadOptionsAt = Infinity;
  for (;;) {
    const options = await findOwnOptions(dropdown);
    const match = options?.and(namedOptions);
    if (options && (await options.count())) hadOptionsAt = Math.min(hadOptionsAt, Date.now());
    const hasWaited =
      Date.now() - startedAt >= LIST_LOADS_MS || (!isReplay && Date.now() - hadOptionsAt >= OPTIONS_APPEAR_MS);
    if (hasWaited || (await match?.count())) return { options, match };
    await dropdown.frame.waitForTimeout(POLL_INTERVAL_MS);
  }
}

/** The options of this control, or null when they could just as well belong to another one. */
async function findOwnOptions({ frame, element, isListbox, hasOtherOptions }: OpenDropdown) {
  if (isListbox) return visibleOptions(element);
  const namedList = await findNamedList(frame, element);
  if (namedList) return visibleOptions(namedList);
  if (hasOtherOptions) return null;
  const options = visibleOptions(frame);
  const listCount = await options.evaluateAll(
    (nodes) => new Set(nodes.map((node) => node.closest('[role=listbox]'))).size,
  );
  return listCount > 1 ? null : options;
}

/** What the control names as its list, also while that is not in the page yet. */
async function findNamedList(frame: Frame, element: PageElement) {
  const listIds = await element.evaluate((node) => {
    const control = node instanceof HTMLLabelElement ? (node.control ?? node) : node;
    const names = ['aria-controls', 'aria-owns'].map((attribute) => control.getAttribute(attribute) ?? '');
    return names.join(' ').split(/\s+/).filter(Boolean);
  });
  if (!listIds.length) return null;
  return frame.locator(listIds.map((id) => `[id=${JSON.stringify(id)}]`).join(', '));
}

function visibleOptions(scope: Frame | PageElement) {
  return scope.getByRole('option').filter({ visible: true });
}

/** There a click would take the choice back. */
function isChosenInMultiSelect(option: PageElement) {
  return option.evaluate(
    (node) =>
      node.getAttribute('aria-selected') === 'true' &&
      node.closest('[role=listbox]')?.getAttribute('aria-multiselectable') === 'true',
  );
}

/** The names that `option` is compared with, which can differ from the text in view. */
async function readOptionNames(options: PageElement) {
  const listed = (await options.all()).slice(0, MAX_OPTIONS_IN_MESSAGE);
  return Promise.all(listed.map(async (element) => (await readAccessibleName(element)).name));
}

// ---------- messages ----------

/** Masks before it shortens: half a secret would not be recognized. A shortened name ends in "…". */
function describeMissingOption({ option, maskText }: OptionChoice, names: string[], optionCount: number) {
  const shorten = (name: string) => {
    const masked = maskText(name);
    return masked.length > MAX_OPTION_LENGTH ? masked.slice(0, MAX_OPTION_LENGTH - 1) + '…' : masked;
  };
  const listed: string[] = [];
  for (const name of names.filter(Boolean).slice(0, MAX_OPTIONS_IN_MESSAGE).map(shorten)) {
    if (listed.join(' | ').length + name.length > MAX_OPTIONS_LENGTH) break;
    listed.push(name);
  }
  const others = optionCount - listed.length;
  if (listed.length && others > 0) listed.push(`and ${others} more`);
  return `No option "${shorten(option)}". Options: ${listed.join(' | ') || 'none'}`;
}

function normalizeSpaces(text: string) {
  return text.trim().replace(/\s+/g, ' ');
}
