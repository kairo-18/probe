import type { AndroidNode, AndroidScreen } from '../device.ts';

/** What a finding says when a text that should be on the screen is not. */
export const NOT_ON_SCREEN = 'Not on the screen';

/** A check that names a text and expects that same text asks whether it is on the screen. */
export function asksForPresence({ target, expected }: { target: string; expected: string }) {
  return target === expected;
}

/** The one visible control a target names. Several matches are never narrowed down by position or likeness, only by a number. */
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

export function controlsNamed(screen: AndroidScreen, target: string) {
  if (!target.trim()) throw new Error('Name a control by its resource id, description or label.');
  const named = (name: string) =>
    withoutCaptions(
      screen.nodes.filter((node) => node.box.w > 0 && node.box.h > 0 && namesOf(node).includes(name)),
      name,
    );
  const matches = named(target);
  const numbered = matches.length ? null : NUMBERED_NAME.exec(target);
  if (!numbered) return matches;
  const [, name = '', number, count] = numbered;
  const all = named(name);
  // With more or fewer of them than before, the number says nothing about which one was meant.
  return all.length === Number(count) ? all.slice(Number(number) - 1, Number(number)) : [];
}

/** The words beside a switch, or a heading over a button, carry its name and do nothing. Only one can be meant. */
function withoutCaptions(nodes: AndroidNode[], name: string) {
  if (nodes.some(({ text, description }) => text !== name && description !== name)) return nodes;
  const usable = nodes.filter(({ clickable, isChecked, isField }) => clickable || isField || isChecked !== undefined);
  return usable.length === 1 && nodes.every((node) => node === usable[0] || !node.id) ? usable : nodes;
}

/** Lists repeat themselves: every row can have an Edit button. */
const NUMBERED_NAME = /^(.+) \[(\d{1,3}) of (\d{1,3})\]$/;
export const numberName = (name: string, number: number, count: number) => `${name} [${number} of ${count}]`;
export const withoutNumber = (target: string) => NUMBERED_NAME.exec(target)?.[1] ?? target;

/** For presence checks: what a person can see or hear. A resource id is neither. */
export function controlsShowing(screen: AndroidScreen, shown: string) {
  return screen.nodes.filter(
    ({ box, text, description }) => box.w > 0 && box.h > 0 && (text === shown || description === shown),
  );
}

export function namesOf({ id, text, description }: AndroidNode) {
  const separator = id.indexOf(':id/');
  const shortId = separator < 0 ? id : id.slice(separator + ':id/'.length);
  return [id, shortId, ...(separator < 0 ? [] : ['id/' + shortId]), description, text];
}
