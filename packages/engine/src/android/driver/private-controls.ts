// What of a screen is hidden because it is private: always a whole control with everything inside it. A smaller part
// would not do, because the controls inside often say the same in pieces.
import type { Box } from '@probe/contract';
import type { XmlElement } from '../../../../../eval/android/manifest-xml.ts';
import { HIDDEN_ACCOUNT, hideAccount, mayNameAccount } from './account-text.ts';
import { DeviceError } from './device-error.ts';
import { MAX_TEXT_LENGTH, holdsCredentials, holdsSecret, isPrivate, normalize } from './visible-text.ts';

/** Withholding the screen also withholds the picture of it. */
export class PrivateScreen extends DeviceError {}

export interface ScreenElement {
  element: XmlElement;
  id: string;
  text: string;
  description: string;
  box: Box;
}

export function findPrivate(elements: ScreenElement[], accountText?: string): Set<ScreenElement> {
  const texts = (one: ScreenElement) => [one.id, one.text, one.description];
  if (
    elements.some(
      (one) => texts(one).some((text) => text.length > MAX_TEXT_LENGTH) || readTogether(one).some(holdsSecret),
    )
  )
    throw new PrivateScreen(
      'This screen shows a password, a card number or a very long text. Probe did not record it.',
    );
  const hidden = new Set<ScreenElement>();
  const sources = elements.filter((one) => isPrivateControl(one, accountText));
  const byElement = new Map(elements.map((one) => [one.element, one]));
  for (const source of sources) hideTree(source.element, byElement, hidden);
  hideDrawnInside(sources, elements, hidden);
  if (accountText) hideAccountParts(elements, accountText, hidden);
  return hidden;
}

/**
 * One can say what the other is, as "Password:" and the password, or both are halves of one number. Many apps give
 * the same twice, and that says nothing new.
 */
function readTogether({ text, description }: ScreenElement) {
  if (!text || !description || normalize(text) === normalize(description)) return [text || description];
  const orders = [
    [text, description],
    [description, text],
  ];
  return [text, description, ...orders.flatMap((order) => [order.join(' '), order.join('')])];
}

/** Words may stand beside the account. Whatever else follows it could be its password. */
const ONLY_WORDS = /^[\p{L}\p{M}\s.,!?'’()·–-]*$/u;

function isPrivateControl(one: ScreenElement, accountText?: string) {
  // Not by its ID: nobody sees that, and web pages give long random ones to whole pages.
  if ([one.text, one.description].some((text) => isPrivateBeside(text, accountText))) return true;
  return (
    accountText !== undefined &&
    readTogether(one).some((text) => mayNameAccount(text, accountText) && isPrivateBeside(text, accountText))
  );
}

function isPrivateBeside(text: string, accountText?: string) {
  if (!accountText || !mayNameAccount(text, accountText)) return isPrivate(text);
  const shown = hideAccount(normalize(text), accountText);
  const after = shown.slice(shown.indexOf(HIDDEN_ACCOUNT) + HIDDEN_ACCOUNT.length).replaceAll(HIDDEN_ACCOUNT, '');
  return isPrivate(shown) || holdsCredentials(text) || !ONLY_WORDS.test(after);
}

function hideTree(element: XmlElement, byElement: Map<XmlElement, ScreenElement>, hidden: Set<ScreenElement>) {
  const known = byElement.get(element);
  if (known && hidden.has(known)) return; // and so is everything inside it
  if (known) hidden.add(known);
  for (const child of element.children) hideTree(child, byElement, hidden);
}

/** Some frameworks list what a box holds beside it. */
function hideDrawnInside(sources: ScreenElement[], elements: ScreenElement[], hidden: Set<ScreenElement>) {
  const frames = sources.map(({ box }) => box);
  for (const one of elements) if (!hidden.has(one) && frames.some((frame) => isInside(one.box, frame))) hidden.add(one);
}

const isInside = (box: Box, frame: Box) =>
  box.x >= frame.x && box.y >= frame.y && box.x + box.w <= frame.x + frame.w && box.y + box.h <= frame.y + frame.h;

/** The account itself is replaced where it stands. In pieces it cannot be, so they are hidden. */
function hideAccountParts(elements: ScreenElement[], accountText: string, hidden: Set<ScreenElement>) {
  const account = wordsOf(accountText).join('');
  const frames = elements.filter((one) =>
    [one.text, one.description].some((text) => mayNameAccount(text, accountText)),
  );
  // Beside the whole account there can be a piece of it once more.
  const isPiece = (text: string) =>
    wordsOf(hideAccount(text, accountText).replaceAll(HIDDEN_ACCOUNT, ' ')).some((word) => account.includes(word));
  for (const one of elements) {
    if (![one.text, one.description].some(isPiece)) continue;
    if (frames.some((frame) => frame !== one && isInside(one.box, frame.box))) hidden.add(one);
  }
}

const wordsOf = (text: string) =>
  normalize(text)
    .toLowerCase()
    .match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
