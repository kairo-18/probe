import type { AndroidNode, AndroidScreen } from '../device.ts';
import { isAround, namesBeside } from './names-beside.ts';

/** What a finding says when a text that should be on the screen is not. */
export const NOT_ON_SCREEN = 'Not on the screen';

/** A check that names a text and expects that same text asks whether it is on the screen. */
export function asksForPresence({ target, expected }: { target: string; expected: string }) {
  return target === expected;
}

/** The one visible control a target names. Several are never narrowed down by position or likeness, only by number. */
export function findControl(screen: AndroidScreen, target: string): AndroidNode {
  const matches = controlsNamed(screen, target);
  const [control] = matches;
  if (!control) throw new Error(`No visible control is named exactly ${JSON.stringify(target)}.`);
  if (matches.length > 1)
    throw new Error(
      `${matches.length} controls are named ${JSON.stringify(target)}. Choose one as ${JSON.stringify(numberName(target, 1, matches.length))}, counted from the top, or use its full resource id.`,
    );
  return control;
}

/** From the top, and each line from the left. The order in which an app lists its controls can be any other. */
export function controlsNamed(screen: AndroidScreen, target: string) {
  if (!target.trim()) throw new Error('Name a control by its resource id, description or label.');
  const matches = controlsCalled(screen, target);
  const numbered = matches.length ? null : NUMBERED_NAME.exec(target);
  if (!numbered) return matches;
  const [, name = '', number, count] = numbered;
  const alike = controlsCalled(screen, name);
  // With more or fewer of them than before, the number says nothing about which one was meant.
  return alike.length === Number(count) ? alike.slice(Number(number) - 1, Number(number)) : [];
}

function controlsCalled(screen: AndroidScreen, name: string) {
  const visible = screen.nodes.filter(({ box }) => box.w > 0 && box.h > 0);
  const matches = withoutCaptions(
    visible.filter((node) => namesOf(node).includes(name)),
    name,
    visible,
  );
  if (matches.length) return matches.toSorted(byPlace);
  const beside = namesBeside(visible);
  return visible.filter((node) => beside.get(node) === name).toSorted(byPlace);
}

export const byPlace = (one: AndroidNode, two: AndroidNode) => one.box.y - two.box.y || one.box.x - two.box.x;

/**
 * The words beside a switch, or a heading over a button, carry its name and do nothing. Only one can be meant.
 * Words inside another box that takes a tap are a button of their own.
 */
function withoutCaptions(nodes: AndroidNode[], name: string, visible: AndroidNode[]) {
  if (nodes.some(({ text, description }) => text !== name && description !== name)) return nodes;
  const usable = nodes.filter(isUsable);
  const [control] = usable;
  if (!control || usable.length > 1) return nodes;
  const isButton = (words: AndroidNode) =>
    visible.some((frame) => frame.clickable && isAround(frame, words) && !isAround(frame, control));
  return nodes.every((node) => node === control || (!node.id && !isButton(node))) ? usable : nodes;
}

const isUsable = ({ clickable, isField, isChecked }: AndroidNode) => clickable || isField || isChecked !== undefined;

/** Lists repeat themselves: every row can have an Edit button. */
const NUMBERED_NAME = /^(.+) \[(\d{1,3}) of (\d{1,3})\]$/;
export const numberName = (name: string, number: number, count: number) => `${name} [${number} of ${count}]`;
export const withoutNumber = (target: string) => NUMBERED_NAME.exec(target)?.[1] ?? target;

/**
 * For presence checks: what a person can see or hear. A resource id is neither. The words can be a part of a longer
 * text, such as "$311.88" in "Yearly cost: $311.88", but not of another word or amount.
 */
export function controlsShowing(screen: AndroidScreen, shown: string) {
  const words = toWordPattern(shown);
  return screen.nodes.filter(
    ({ box, text, description }) =>
      box.w > 0 && box.h > 0 && [text, description].some((seen) => seen === shown || words.test(seen)),
  );
}

/** "-$10.00", "5%", "2/5" and "$5" are other amounts than "$10.00" and "5". */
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

export function namesOf({ id, text, description }: AndroidNode) {
  const separator = id.indexOf(':id/');
  const shortId = separator < 0 ? id : id.slice(separator + ':id/'.length);
  return [id, shortId, ...(separator < 0 ? [] : ['id/' + shortId]), description, text];
}
