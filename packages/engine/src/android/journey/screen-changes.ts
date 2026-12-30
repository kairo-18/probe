import type { AndroidNode, AndroidScreen } from '../device.ts';

export function isSameScreen(before: AndroidScreen, after: AndroidScreen) {
  return (
    before.nodes.length === after.nodes.length && before.nodes.every((node, index) => isSame(node, after.nodes[index]!))
  );
}

function isSame(before: AndroidNode, after: AndroidNode) {
  const [from, to] = [before.box, after.box];
  return (
    contentOf(before) === contentOf(after) && from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h
  );
}

function contentOf({ id, text, description, enabled, clickable, isChecked, isSelected, hiddenText }: AndroidNode) {
  return JSON.stringify([id, text, description, enabled, clickable, isChecked, isSelected, hiddenText]);
}
