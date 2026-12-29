import type { AndroidNode, AndroidScreen } from '../device.ts';

/** What a finding says when a text that should be on the screen is not. */
export const NOT_ON_SCREEN = 'Not on the screen';

/** A check that names a text and expects that same text asks whether it is on the screen. */
export function asksForPresence({ target, expected }: { target: string; expected: string }) {
  return target === expected;
}

/** The one visible control a target names. Several matches are never narrowed down by position or likeness. */
export function findControl(screen: AndroidScreen, target: string): AndroidNode {
  const matches = controlsNamed(screen, target);
  const [control] = matches;
  if (!control) throw new Error(`No visible control is named exactly ${JSON.stringify(target)}.`);
  if (matches.length > 1)
    throw new Error(`${matches.length} controls are named ${JSON.stringify(target)}. Use a full resource id.`);
  return control;
}

export function controlsNamed(screen: AndroidScreen, target: string) {
  if (!target.trim()) throw new Error('Name a control by its resource id, description or label.');
  return screen.nodes.filter((node) => node.box.w > 0 && node.box.h > 0 && namesOf(node).includes(target));
}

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
