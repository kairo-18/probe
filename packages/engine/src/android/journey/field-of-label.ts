// Many forms put a text above or before a field, and nothing says that they belong together. A person knows.
// Apps list a control after the box it is in, and a dialog after everything behind it. So the order of the controls
// tells what belongs together where the places alone would not.
import type { AndroidNode } from '../device.ts';
import { isAround } from './names-beside.ts';

/** Some pages keep a field of a few pixels for the keyboard. */
const SMALLEST_FIELD = 20;

/** The field to type into when a tester names this control: itself, unless it is only the label of one. */
export function fieldOfLabel(nodes: AndroidNode[], control: AndroidNode): AndroidNode {
  if (control.isField || control.clickable || !(control.text || control.description)) return control;
  const index = nodes.indexOf(control);
  // A text inside a field or button already leads to it.
  if (nodes.some((node, place) => isUsable(node) && isSmall(node, control) && holds(nodes, place, index)))
    return control;
  const following = nodes.slice(index + 1);
  const near = following
    .filter(({ isField, enabled, box }) => isField && enabled && box.w >= SMALLEST_FIELD && box.h >= SMALLEST_FIELD)
    .map((field) => ({ field, gap: gapTo(control, field) }))
    .filter(({ field, gap }) => gap <= Math.max(field.box.h, control.box.h * 2))
    .toSorted((one, two) => one.gap - two.gap);
  const [nearest] = near;
  if (!nearest) return control;
  const between = following.slice(0, following.indexOf(nearest.field));
  return between.some((node) => isBetween(node, control, nearest.field)) ? control : nearest.field;
}

const isUsable = ({ isField, clickable }: AndroidNode) => isField || clickable;

/** A page that takes taps is around everything. */
const isSmall = (outer: AndroidNode, inner: AndroidNode) => outer.box.h <= inner.box.h * 4;

/** Everything listed from the outer one up to the inner one is in it. Behind a dialog there is always more. */
const holds = (nodes: AndroidNode[], outer: number, inner: number) =>
  outer < inner && nodes.slice(outer + 1, inner + 1).every((node) => isAround(nodes[outer]!, node));

/** Below it, or after it on the same line. Infinite for anything else. */
function gapTo({ box: label }: AndroidNode, { box: field }: AndroidNode) {
  const isBelow = field.y >= label.y + label.h / 2 && field.x < label.x + label.w && label.x < field.x + field.w;
  if (isBelow) return Math.max(0, field.y - (label.y + label.h));
  const middle = label.y + label.h / 2;
  const isAfter = middle >= field.y && middle < field.y + field.h && field.x >= label.x + label.w / 2;
  return isAfter ? Math.max(0, field.x - (label.x + label.w)) : Infinity;
}

/** Then that text is the label, and this one says something else. */
function isBetween({ text, description, box }: AndroidNode, label: AndroidNode, field: AndroidNode) {
  const middle = box.y + box.h / 2;
  const isInColumn = box.x < field.box.x + field.box.w && field.box.x < box.x + box.w;
  return Boolean(text || description) && middle > label.box.y + label.box.h && middle < field.box.y && isInColumn;
}
