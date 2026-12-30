import type { ElementHandle, Frame, Locator as PageElement } from 'playwright-core';
import type { Locator, ReplayAction } from '@probe/contract';
import { readAccessibleName } from './accessible-name.ts';
import { findOwnOptions, isListNamed, type OptionSearch, visibleOptions } from './own-options.ts';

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
  /** A click on the same control came just before: its list can still be on the way. */
  mayBeOpening: boolean;
  /** Throws when the option must not be used. The element is there when it has to be clicked. */
  assertAllowed: (label: string, optionElement?: ElementHandle<Element>) => Promise<void>;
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

  const dropdown = await openDropdown(choice, kind);
  try {
    await chooseCustomOption(choice, dropdown);
  } catch (error) {
    throw dropdown.wasClickedOpen ? new DropdownLeftOpenError(error, choice.target) : error;
  } finally {
    await dropdown.control.dispose().catch(() => {});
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
  await choice.assertAllowed(match.label);
  // Without the options chosen before, a select that takes several would drop them.
  const chosen = select.isMultiple ? select.options.filter(({ isSelected }) => isSelected) : [];
  // All three must still fit: the page can replace the options at any time.
  const targetSelect = await resolveNativeSelectLocator(choice.element);
  await targetSelect.selectOption([...chosen, match].map(({ index, value, label }) => ({ index, value, label })));
}

async function resolveNativeSelectLocator(element: PageElement) {
  const isLabel = await element.evaluate(
    (node) => node instanceof HTMLLabelElement && node.control instanceof HTMLSelectElement,
  );
  if (!isLabel) return element;
  const handle = await element.evaluateHandle((node) => (node as HTMLLabelElement).control as HTMLSelectElement);
  const select = handle.asElement();
  if (!select) {
    await handle.dispose();
    return element;
  }
  return {
    selectOption: async (values: Parameters<PageElement['selectOption']>[0]) => {
      try {
        return await select.selectOption(values);
      } finally {
        await handle.dispose();
      }
    },
  };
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
    if ((match && !match.isDisabled && !select.isDisabled) || Date.now() - startedAt >= waitMs)
      return { select, match };
    await element.page().waitForTimeout(POLL_INTERVAL_MS);
  }
}

function readNativeSelect(element: PageElement) {
  return element.evaluate((node) => {
    const select = (node instanceof HTMLLabelElement ? node.control : node) as HTMLSelectElement;
    const options = [...select.options].map(({ index, value, label, selected, disabled, parentElement }) => ({
      index,
      value,
      label: label.trim().replace(/\s+/g, ' '),
      isSelected: selected,
      isDisabled: disabled || (parentElement instanceof HTMLOptGroupElement && parentElement.disabled),
    }));
    return { isDisabled: select.matches(':disabled'), isMultiple: select.multiple, options };
  });
}

// ---------- custom dropdown ----------

interface OpenDropdown extends OptionSearch {
  wasClickedOpen: boolean;
}

async function openDropdown(choice: OptionChoice, kind: 'listbox' | 'open' | 'closed' | 'unknown') {
  const { element } = choice;
  const control = (await element.elementHandle()) as ElementHandle<Element> | null;
  if (!control) throw Error('The control is gone.');
  const frame = await control.ownerFrame();
  if (!frame) {
    await control.dispose().catch(() => {});
    throw Error('The control is gone.');
  }
  const dropdown: OpenDropdown = { frame, element, control, hasOtherOptions: false, wasClickedOpen: false };
  if (kind === 'listbox' || (await isNamedListOpen(dropdown, kind))) return dropdown;

  if (choice.mayBeOpening) await waitForOptions(frame);
  const optionsBefore = await visibleOptions(frame).elementHandles();
  try {
    if (kind === 'open' && !optionsBefore.length) return dropdown;
    await element.click();
    if (kind === 'closed' || !optionsBefore.length)
      return { ...dropdown, wasClickedOpen: true, hasOtherOptions: optionsBefore.length > 0 };

    // Whether these options were its own shows now: then the click has closed them.
    const { isClosed, hasOtherOptions } = await observeClick(dropdown, optionsBefore);
    if (isClosed) await element.click();
    return { ...dropdown, wasClickedOpen: !isClosed, hasOtherOptions };
  } finally {
    await disposeHandles(optionsBefore);
  }
}

async function isNamedListOpen(dropdown: OpenDropdown, kind: 'open' | 'closed' | 'unknown') {
  if (kind === 'closed' || !(await isListNamed(dropdown))) return false;
  return kind === 'open' || !!(await findOwnOptions(dropdown, ''))?.length;
}

async function waitForOptions(frame: Frame) {
  const deadline = Date.now() + LIST_LOADS_MS;
  while (Date.now() < deadline && !(await visibleOptions(frame).count())) await frame.waitForTimeout(POLL_INTERVAL_MS);
}

/** The control was open when options went away and no others came. A list that opens can take a moment. */
async function observeClick(dropdown: OpenDropdown, optionsBefore: ElementHandle[]) {
  const { frame } = dropdown;
  const deadline = Date.now() + OPTIONS_APPEAR_MS;
  for (;;) {
    const options = await visibleOptions(frame).elementHandles();
    try {
      const newCount = await frame.evaluate(
        ({ now, before }) => now.filter((option) => !before.includes(option)).length,
        { now: options, before: optionsBefore },
      );
      const leftCount = options.length - newCount;
      const isOpen = newCount > 0 || (await isListNamed(dropdown));
      if (isOpen || Date.now() >= deadline)
        return { isClosed: !isOpen && leftCount < optionsBefore.length, hasOtherOptions: leftCount > 0 };
    } finally {
      await disposeHandles(options);
    }
    await frame.waitForTimeout(POLL_INTERVAL_MS);
  }
}

async function chooseCustomOption(choice: OptionChoice, dropdown: OpenDropdown) {
  const { option, assertAllowed } = choice;
  const options = await waitForOwnOption(choice, dropdown);
  if (!options) throw Error('The page does not say which list belongs to this control. Click the option by its ref.');
  try {
    if (!options.length) throw Error('No options appeared. Read the page and choose from what opened.');
    const [match, ...others] = options.filter(({ isMatch }) => isMatch);
    if (!match) {
      const names = await readOptionNames(options.map(({ locator }) => locator));
      throw Error(describeMissingOption(choice, names, options.length));
    }
    if (others.length)
      throw Error(`${others.length + 1} options are called "${option}". Click the right one by its ref.`);
    if (await match.element.isDisabled()) throw Error(`Option "${option}" is disabled.`);
    await assertAllowed(option, match.element);
    if (!match.isChosen) await match.element.click();
  } finally {
    await disposeHandles(options.map(({ element }) => element));
  }
}

/** Waits until the option can be chosen, and looks the list up again each time: some pages add or name it late. */
async function waitForOwnOption({ option, isReplay }: OptionChoice, dropdown: OpenDropdown) {
  const startedAt = Date.now();
  let hadOptionsAt = Infinity;
  for (;;) {
    const options = await findOwnOptions(dropdown, option.trim());
    if (options?.length) hadOptionsAt = Math.min(hadOptionsAt, Date.now());
    const hasWaited =
      Date.now() - startedAt >= LIST_LOADS_MS || (!isReplay && Date.now() - hadOptionsAt >= OPTIONS_APPEAR_MS);
    const match = options?.find(({ isMatch }) => isMatch);
    if (hasWaited || (match && !(await match.element.isDisabled()))) return options;
    if (options) await disposeHandles(options.map(({ element }) => element));
    await dropdown.frame.waitForTimeout(POLL_INTERVAL_MS);
  }
}

async function disposeHandles(handles: ElementHandle[]) {
  await Promise.all(handles.map((handle) => handle.dispose().catch(() => {})));
}

/** The names that `option` is compared with, which can differ from the text in view. */
async function readOptionNames(options: PageElement[]) {
  const listed = options.slice(0, MAX_OPTIONS_IN_MESSAGE);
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
  for (const name of closestFirst(names.filter(Boolean), option).slice(0, MAX_OPTIONS_IN_MESSAGE).map(shorten)) {
    if (listed.join(' | ').length + name.length > MAX_OPTIONS_LENGTH) break;
    listed.push(name);
  }
  const others = optionCount - listed.length;
  if (listed.length && others > 0) listed.push(`and ${others} more`);
  return `No option "${shorten(option)}". Options: ${listed.join(' | ') || 'none'}`;
}

/** In a long list, the names that contain what was asked for, or start like it, are the ones worth showing. */
function closestFirst(names: string[], option: string) {
  const wanted = option.trim().toLowerCase();
  const distance = (name: string) => {
    const candidate = name.toLowerCase();
    if (candidate.includes(wanted) || wanted.includes(candidate)) return 0;
    return candidate.split(' ')[0] === wanted.split(' ')[0] ? 1 : 2;
  };
  return names.toSorted((one, other) => distance(one) - distance(other));
}

function normalizeSpaces(text: string) {
  return text.trim().replace(/\s+/g, ' ');
}
