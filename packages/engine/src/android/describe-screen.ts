import { wrapUntrusted } from '../safety/untrusted-content.ts';
import type { AndroidNode, AndroidScreen } from './device.ts';
import { cleanText } from './inputs.ts';

const MAX_CONTROLS = 150;
const MAX_TEXT_LENGTH = 300;

/** What a tester reads: only what can be named, each with what a person could do there. */
export function describeScreen({ nodes }: AndroidScreen) {
  const frames = nodes.filter((node) => node.clickable && !isNamed(node));
  const controls = nodes.filter(isNamed).slice(0, MAX_CONTROLS);
  return wrapUntrusted(JSON.stringify(controls.map((node) => describe(node, frameAround(node, frames)))));
}

const isNamed = ({ id, text, description }: AndroidNode) => Boolean(id || text || description);

/** Many apps draw a button as an unnamed box with a label inside. A tap on the label reaches the box. */
function frameAround({ box }: AndroidNode, frames: AndroidNode[]) {
  const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
  return frames
    .filter((frame) => frame.box.w * frame.box.h >= box.w * box.h)
    .filter(({ box: outer }) => x >= outer.x && x < outer.x + outer.w && y >= outer.y && y < outer.y + outer.h)
    .toSorted((one, two) => one.box.w * one.box.h - two.box.w * two.box.h)[0];
}

function describe(node: AndroidNode, frame?: AndroidNode) {
  const { id, text, description, enabled } = node;
  const isField = node.isField || frame?.isField;
  return {
    ...(id && { id: shorten(id) }),
    ...(text && { text: shorten(text) }),
    ...(description && { description: shorten(description) }),
    ...(isField ? { field: true } : (node.clickable || frame) && { clickable: true }),
    ...((!enabled || frame?.enabled === false) && { disabled: true }),
  };
}

const shorten = (text: string) => cleanText(text).slice(0, MAX_TEXT_LENGTH);
