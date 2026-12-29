import type { AndroidNode } from '../device.ts';

/** Longer words are content, and change more often than a label. */
const MAX_WORDS = 80;

/**
 * Many apps leave a checkbox or an icon without any name, not even one for a screen reader. A person knows it by what
 * it stands beside, as in "checkbox beside Buy milk", and so does a replay: where it is does not count.
 */
export function namesBeside(nodes: AndroidNode[]): Map<AndroidNode, string> {
  const words = nodes.filter(({ text, description }) => isLabel(text || description));
  const names = new Map<AndroidNode, string>();
  for (const node of nodes) {
    const kind = kindOf(node);
    if (!kind || words.some((word) => word === node || isAround(node, word))) continue;
    const label = findNearest(node, words);
    if (label) names.set(node, `${kind} beside ${label.text || label.description}`);
  }
  return names;
}

const isLabel = (text: string) => text.trim() !== '' && text.length <= MAX_WORDS;

/** Null for whatever has a name, or cannot be used. */
function kindOf({ id, text, description, clickable, isField, isChecked }: AndroidNode) {
  if (id || text || description) return null;
  if (isField) return 'field';
  if (isChecked !== undefined) return 'checkbox';
  return clickable ? 'button' : null;
}

/** On the same line, or else right above or below. */
function findNearest(node: AndroidNode, words: AndroidNode[]) {
  const middle = node.box.y + node.box.h / 2;
  // A box around everything, such as a list with a name, stands beside nothing.
  const others = words.filter((word) => !isAround(word, node));
  const inLine = others.filter(({ box }) => middle >= box.y && middle < box.y + box.h);
  if (inLine.length) return minBy(inLine, (word) => gap(node.box.x, node.box.w, word.box.x, word.box.w));
  const inColumn = others.filter((word) => gap(node.box.x, node.box.w, word.box.x, word.box.w) === 0);
  const nearest = minBy(inColumn, (word) => gap(node.box.y, node.box.h, word.box.y, word.box.h));
  return nearest && gap(node.box.y, node.box.h, nearest.box.y, nearest.box.h) <= node.box.h ? nearest : undefined;
}

const gap = (start: number, size: number, otherStart: number, otherSize: number) =>
  Math.max(0, otherStart - (start + size), start - (otherStart + otherSize));

function minBy(nodes: AndroidNode[], measure: (node: AndroidNode) => number) {
  return nodes.toSorted((one, two) => measure(one) - measure(two))[0];
}

/** Whether the middle of `inner` is in `outer`, so that a tap on it reaches both. */
export function isAround({ box: outer }: AndroidNode, { box }: AndroidNode) {
  const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
  return x >= outer.x && x < outer.x + outer.w && y >= outer.y && y < outer.y + outer.h;
}
