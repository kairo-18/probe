import { wrapUntrusted } from '../safety/untrusted-content.ts';
import type { AndroidNode, AndroidScreen } from './device.ts';
import { PRIVATE_TEXT } from './driver/visible-text.ts';
import { cleanText } from './inputs.ts';
import { controlsNamed, namesOf, numberName } from './journey/find-control.ts';
import { isAround, namesBeside } from './journey/names-beside.ts';

const MAX_CONTROLS = 150;
const MAX_TEXT_LENGTH = 300;
/** A box around this much of the screen and this many controls is the page, not a button around its label. */
const [PAGE_PART, PAGE_CONTROLS] = [0.7, 3];
/** The end of a longer name would be cut off, and with it the number. */
const MAX_NAME_LENGTH = 250;

/** What a tester reads: only what can be named, each with what a person could do there. */
export function describeScreen(screen: AndroidScreen) {
  const { nodes } = screen;
  const pages = findPages(nodes);
  const frames = nodes.filter((node) => node.clickable && !isNamed(node) && !pages.has(node));
  const beside = namesBeside(nodes);
  const controls = nodes.filter((node) => beside.has(node) || isWorthNaming(node, pages)).slice(0, MAX_CONTROLS);
  return wrapUntrusted(
    JSON.stringify(
      controls.map((node) => ({
        ...nameApart(node, screen, beside.get(node)),
        ...describe(node, frameAround(node, frames)),
      })),
    ),
  );
}

const sizeOf = ({ box }: AndroidNode) => box.w * box.h;

function findPages(nodes: AndroidNode[]) {
  const screenSize = Math.max(...nodes.map(sizeOf));
  const words = nodes.filter(({ text, description }) => text || description);
  const isPage = (node: AndroidNode) =>
    sizeOf(node) > screenSize * PAGE_PART && words.filter((word) => isAround(node, word)).length >= PAGE_CONTROLS;
  return new Set(nodes.filter(isPage));
}

const isNamed = ({ id, text, description }: AndroidNode) => Boolean(id || text || description);

/** An ID alone belongs to the layout, unless a person can use the thing: then it is a button without words. */
function isWorthNaming(node: AndroidNode, pages: Set<AndroidNode>) {
  if (node.text || node.description) return true;
  const isUsable = (node.clickable && !pages.has(node)) || node.isField || node.isChecked !== undefined;
  return Boolean(node.id) && isUsable;
}

/** Only for a control that none of its own names tells from the others. */
function nameApart(node: AndroidNode, screen: AndroidScreen, nameBeside?: string) {
  const names = namesOf(node).filter((name) => name.trim() && name !== PRIVATE_TEXT);
  if (names.some((name) => isAlone(controlsNamed(screen, name), node))) return {};
  const shared = names.at(-1) || nameBeside;
  if (!shared || shared.length > MAX_NAME_LENGTH) return {};
  const alike = controlsNamed(screen, shared);
  if (!alike.includes(node)) return {}; // the words beside a control
  return { name: isAlone(alike, node) ? shared : numberName(shared, alike.indexOf(node) + 1, alike.length) };
}

const isAlone = (alike: AndroidNode[], node: AndroidNode) => alike.length === 1 && alike[0] === node;

/** Many apps draw a button as an unnamed box with a label inside. A tap on the label reaches the box. */
function frameAround(node: AndroidNode, frames: AndroidNode[]) {
  return frames
    .filter((frame) => sizeOf(frame) >= sizeOf(node) && isAround(frame, node))
    .toSorted((one, two) => sizeOf(one) - sizeOf(two))[0];
}

function describe(node: AndroidNode, frame?: AndroidNode) {
  const { id, text, description, enabled } = node;
  const isField = node.isField || frame?.isField;
  const isChecked = node.isChecked ?? frame?.isChecked;
  return {
    ...(id && { id: shorten(id) }),
    ...(text && { text: shorten(text) }),
    ...(description && description !== text && { description: shorten(description) }),
    ...(isField ? { field: true } : (node.clickable || frame) && { clickable: true }),
    ...(isChecked !== undefined && { checked: isChecked }),
    ...((node.isSelected || frame?.isSelected) && { selected: true }),
    ...((!enabled || frame?.enabled === false) && { disabled: true }),
  };
}

const shorten = (text: string) => cleanText(text).slice(0, MAX_TEXT_LENGTH);
