import type { ElementHandle, Frame, Locator as PageElement } from 'playwright-core';

export interface OptionSearch {
  /** The frame of the control: its list is there, not in the page around it. */
  frame: Frame;
  element: PageElement;
  /** The control as it was found. Some pages replace it when it opens. */
  control: ElementHandle<Element>;
  /** Options of something else are in view too. Only a control that names its list can tell them apart. */
  hasOtherOptions: boolean;
}

export interface OwnOption {
  element: ElementHandle<Element>;
  /** Finds its name for a message. */
  locator: PageElement;
  isMatch: boolean;
  /** Selected in a list that takes several: a click would take the choice back. */
  isChosen: boolean;
}

export function visibleOptions(frame: Frame) {
  return frame.getByRole('option').filter({ visible: true });
}

/** The visible options of this control, or null when they could just as well belong to another one. */
export async function findOwnOptions(search: OptionSearch, wantedName: string): Promise<OwnOption[] | null> {
  const { frame, hasOtherOptions } = search;
  const options = (await visibleOptions(frame).elementHandles()) as ElementHandle<Element>[];
  const named = frame.getByRole('option', { name: wantedName, exact: true });
  const matches = (await named.elementHandles()) as ElementHandle<Element>[];
  const { control, isFresh } = await findControl(search);
  try {
    const found = await frame.evaluate(sortOutOptions, { control, options, matches });
    if (!found.isListNamed && (hasOtherOptions || found.listCount > 1)) {
      await Promise.all(options.map((option) => option.dispose().catch(() => {})));
      return null;
    }
    const keptIndexes = new Set(found.own.map(({ index }) => index));
    await Promise.all(
      options.filter((_, index) => !keptIndexes.has(index)).map((option) => option.dispose().catch(() => {})),
    );
    return found.own.map(({ index, ...states }) => ({
      element: options[index]!,
      locator: visibleOptions(frame).nth(index),
      ...states,
    }));
  } finally {
    await Promise.all(matches.map((match) => match.dispose().catch(() => {})));
    if (isFresh) await control.dispose().catch(() => {});
  }
}

/** True when the control is a list itself or says which one it has, also while that is not in the page yet. */
export async function isListNamed(search: OptionSearch) {
  const { control, isFresh } = await findControl(search);
  try {
    return (await search.frame.evaluate(sortOutOptions, { control, options: [], matches: [] })).isListNamed;
  } finally {
    if (isFresh) await control.dispose().catch(() => {});
  }
}

/** Looks it up again each time: a page can draw it anew with the name of its list. */
async function findControl({ element, control }: OptionSearch) {
  if ((await element.count()) !== 1) return { control, isFresh: false };
  const fresh = (await element.elementHandle()) as ElementHandle<Element> | null;
  return fresh ? { control: fresh, isFresh: true } : { control, isFresh: false };
}

interface FoundNodes {
  control: Element;
  options: Element[];
  matches: Element[];
}

/** Runs in the page, in one go: nothing can change between finding the list and looking at its options. */
function sortOutOptions({ control: found, options, matches }: FoundNodes) {
  const control = found instanceof HTMLLabelElement ? (found.control ?? found) : found;
  const isListbox = control.getAttribute('role') === 'listbox';

  /** As the page is shown: an option in a slot is inside the list around that slot. */
  const parentOf = (node: Node) => (node as Element).assignedSlot ?? node.parentNode ?? (node as ShadowRoot).host;
  const isInside = (node: Node, container: Node) => {
    for (let current: Node | undefined = node; current; current = parentOf(current))
      if (current === container) return true;
    return false;
  };
  const listOf = (option: Element) => {
    for (let node: Node | undefined = option; node; node = parentOf(node))
      if (node instanceof Element && node.getAttribute('role') === 'listbox') return node;
    return null;
  };
  /** Copies of a web component use the same ids: the one next to the control counts, then those around it. */
  const findById = (id: string) => {
    let root = control.isConnected ? control.getRootNode() : document;
    for (;;) {
      const element = (root as Document | ShadowRoot).getElementById(id);
      if (element || !(root instanceof ShadowRoot)) return element;
      root = root.host.getRootNode();
    }
  };

  const ids = ['aria-controls', 'aria-owns'].flatMap((name) => (control.getAttribute(name) ?? '').split(/\s+/));
  const listIds = ids.filter(Boolean);
  const lists: Element[] = listIds.map(findById).filter((list) => list !== null);
  if (isListbox) lists.push(control);
  const isListNamed = isListbox || listIds.length > 0;

  const own = options
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => !isListNamed || lists.some((list) => isInside(option, list)))
    .map(({ option, index }) => ({
      index,
      isMatch: matches.includes(option),
      isChosen:
        option.getAttribute('aria-selected') === 'true' &&
        listOf(option)?.getAttribute('aria-multiselectable') === 'true',
    }));
  return { isListNamed, own, listCount: new Set(options.map(listOf)).size };
}
