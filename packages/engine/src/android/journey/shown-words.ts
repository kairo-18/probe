// Whether words are on a screen. What Probe hides is compared here with its real text, which stays in the memory of the
// engine: it is never shown, stored or sent. So a label is not mistaken for a text, or a hidden text for a missing one.
import type { AndroidNode, AndroidScreen } from '../device.ts';

const LABELS = /\[(?:private text|account)\]/g;
/** Stands where a label was, and is part of no word. */
const GAP = '\uFFFC';

export const HIDDEN_TEXT = 'Probe hides a private text there, so it cannot tell. Check something else.';

/** What everybody may know of it. An app can show such a label itself, and then nothing is hidden. */
const openTexts = ({ text, description, hiddenText }: AndroidNode) =>
  hiddenText === undefined ? [text, description] : [text, description].map((shown) => shown.replaceAll(LABELS, GAP));

/** For presence checks: what a person can see or hear. A resource id is neither. Throws when only a hidden text says so. */
export function controlsShowing({ nodes }: AndroidScreen, words: string) {
  const visible = nodes.filter(({ box }) => box.w > 0 && box.h > 0);
  const pattern = toWordPattern(words);
  const shows = (text: string) => text === words || pattern.test(text);
  const matches = visible.filter((node) => openTexts(node).some(shows));
  if (!matches.length) requireNotHidden({ nodes: visible }, words);
  return matches;
}

/** Throws when something that is hidden says these words, so that nobody takes them for missing. */
export function requireNotHidden({ nodes }: AndroidScreen, words: string) {
  if (nodes.some(({ hiddenText }) => hiddenText && mentions(hiddenText, words))) throw new Error(HIDDEN_TEXT);
}

/** Whether the text of a control is all that it says. */
export const isOpen = (node: AndroidNode) => openTexts(node)[0] === node.text;

/** Generous: only a text that has nothing to do with the words may count as another one. */
const mentions = (hiddenText: string, words: string) => join(hiddenText).includes(join(words));
const join = (text: string) => text.toLowerCase().replaceAll(/\s+/g, '');

/**
 * The words can be a part of a longer text, such as "$311.88" in "Yearly cost: $311.88", but not of another word or
 * amount: "-$10.00", "5%", "2/5" and "$5" are others than "$10.00" and "5".
 */
function toWordPattern(shown: string) {
  const startsWithNumber = /^\p{Sc}?\p{N}/u.test(shown);
  const before = [
    ...(/^[\p{L}\p{N}]/u.test(shown) ? [String.raw`[\p{L}\p{N}\p{M}_]`] : []),
    ...(startsWithNumber ? [String.raw`[-−+]`, String.raw`\p{N}[.,:/]`] : []),
    ...(/^\p{N}/u.test(shown) ? [String.raw`\p{Sc}`] : []),
  ];
  const after = [
    ...(/[\p{L}\p{N}]$/u.test(shown) ? [String.raw`[\p{L}\p{N}\p{M}_]`] : []),
    ...(/\p{N}$/u.test(shown) ? [String.raw`[.,:/]\p{N}`, String.raw`\s?%`] : []),
  ];
  const start = before.length ? `(?<!${before.join('|')})` : '';
  const end = after.length ? `(?!${after.join('|')})` : '';
  return new RegExp(start + RegExp.escape(shown) + end, 'u');
}
