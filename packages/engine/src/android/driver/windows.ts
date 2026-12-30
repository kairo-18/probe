import { isDeepStrictEqual } from 'node:util';
// What `dumpsys window` says about the windows on the screen. Text it does not understand is an error, never a guess.
import type { Box } from '@probe/contract';
import { DeviceError, ScreenNotReady } from './device-error.ts';

export interface DeviceWindow {
  id: string;
  packageName: string;
  box: Box;
  isSecure: boolean;
  isTouchable: boolean;
}

export interface Front {
  focused: DeviceWindow;
  /** Visible windows from the top, the focused one included. */
  visible: DeviceWindow[];
}

export class AppNotInFront extends ScreenNotReady {}

/** `windows` and `displays` are the outputs of those two parts of `dumpsys window`. */
export function readFront(windows: string, displays: string, packageName: string): Front {
  const visible = parseVisibleWindows(windows);
  if (visible.some(({ isSecure }) => isSecure))
    throw new DeviceError('The app protects this screen. Probe does not read it');
  const focusedIds = new Set([...displays.matchAll(/^\s*mCurrentFocus=Window\{([\da-f]+) /gm)].map(([, id]) => id));
  const focused = visible.find(({ id }) => focusedIds.has(id));
  if (focusedIds.size !== 1 || !focused) throw new ScreenNotReady('No window is in front');
  if (focused.packageName !== packageName) throw new AppNotInFront('The app is not in front');
  return { focused, visible };
}

export function parseVisibleWindows(text: string): DeviceWindow[] {
  // The list goes from the top window to the bottom one.
  const [, ...entries] = text.split(/^ {2}(?=Window #\d+ Window\{)/m);
  if (entries.length === 0) throw unclear();
  return entries.flatMap((entry) => {
    const body = sliceTrustedBody(entry);
    const isVisible = lastMatch(body, /^\s*isVisible=(true|false)\s*$/gm)?.[1];
    if (!isVisible) throw unclear();
    return isVisible === 'true' ? [parseWindow(entry, body)] : [];
  });
}

/** Skips the untrusted window title header by slicing from the final `mOwnerUid=` block. */
function sliceTrustedBody(entry: string) {
  const owner = lastMatch(entry, /^\s*mOwnerUid=\d+ .*\bpackage=([\w.]+)/gm);
  if (!owner || owner.index === undefined) throw unclear();
  return entry.slice(owner.index);
}

function parseWindow(entry: string, body: string): DeviceWindow {
  const id = /^Window #\d+ Window\{([\da-f]+) /.exec(entry)?.[1];
  const packageName = /^\s*mOwnerUid=\d+ .*\bpackage=([\w.]+)/m.exec(body)?.[1];
  const flags = lastMatch(body, /^\s*fl=([^\n}]*)/gm)?.[1] ?? lastMatch(body, /\bmAttrs=\{[^\n]*\bfl=([^\n}]*)/gm)?.[1];
  const frameLine = lastMatch(body, /^\s*Frames:.*\bframe=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/gm);
  const edges = frameLine?.slice(1).map(Number);
  // Flags as a bare number would hide the names this file looks for.
  if (!id || !packageName || !edges || flags === undefined || !/^[A-Z_|\s}]*$/.test(flags)) throw unclear();
  const names = new Set(flags.split(/[\s|}]+/).map((name) => name.replace(/^FLAG_/, '')));
  const [left = 0, top = 0, right = 0, bottom = 0] = edges;
  return {
    id,
    packageName,
    box: { x: left, y: top, w: right - left, h: bottom - top },
    isSecure: names.has('SECURE'),
    isTouchable: !names.has('NOT_TOUCHABLE'),
  };
}

function lastMatch(text: string, pattern: RegExp) {
  return [...text.matchAll(pattern)].at(-1);
}

/** Whether something else would get the touch, for example a dialog, the keyboard or a system bar. */
export function isCovered({ focused, visible }: Front, point: { x: number; y: number }) {
  const above = visible.slice(0, visible.indexOf(focused));
  return !contains(focused.box, point) || above.some(({ isTouchable, box }) => isTouchable && contains(box, point));
}

/** The middle, or else another part that a person could touch: a row at the bottom can be half under a system bar. */
export function findTouchPoint(front: Front, { x, y, w, h }: Box) {
  const points = [0.5, 0.25, 0.75, 0.1, 0.9].flatMap((down) =>
    [0.5, 0.25, 0.75].map((across) => ({ x: Math.floor(x + w * across), y: Math.floor(y + h * down) })),
  );
  return points.find((point) => !isCovered(front, point));
}

function contains({ x, y, w, h }: Box, point: { x: number; y: number }) {
  return point.x >= x && point.x < x + w && point.y >= y && point.y < y + h;
}

export function isSameFront(before: Front, after: Front) {
  return isDeepStrictEqual(before, after);
}

function unclear() {
  return new DeviceError('Android described its windows in an unknown way');
}
