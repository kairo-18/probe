// A picture of the app alone. Two captures around the reading of the screen have to be equal, so the picture shows
// what the controls describe. Whatever belongs to another app or to Android is painted over.
import { execFile } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Box } from '@probe/contract';
import { type Picture, encodePng } from '../../../../../eval/android/gates/recording/png.ts';
import type { Front } from './windows.ts';

const run = promisify(execFile);
const RGBA = 1;
/** Width, height and format, and the colour space since Android 9. */
const HEADER_BYTES = [16, 12];
const MAX_PIXELS = 40_000_000;
/** Bars are small. Anything larger means the screen is not the app's. */
const MAX_FOREIGN_PART = 0.25;
const MAX_CURSOR = { w: 10, h: 160 };

/** The raw output of `screencap`, or null for anything else. */
export function parseCapture(bytes: Buffer): Picture | null {
  if (bytes.length < 16) return null;
  const [width, height, format] = [0, 4, 8].map((offset) => bytes.readUInt32LE(offset)) as [number, number, number];
  const size = width * height * 4;
  const isExpected = size > 0 && size / 4 <= MAX_PIXELS && format === RGBA;
  if (!isExpected || !HEADER_BYTES.includes(bytes.length - size)) return null;
  return { width, height, channels: 4, pixels: Buffer.from(bytes.subarray(bytes.length - size)) };
}

/** `hidden` is painted over too. Null when it cannot be shown that the picture holds the app alone, without that. */
export function keepAppOnly(captures: Buffer[], front: Front, hidden: Box[] = []): Picture | null {
  if (hidden.some(({ w, h }) => w <= 0 || h <= 0)) return null;
  const foreign = front.visible.filter(({ packageName }) => packageName !== front.focused.packageName);
  const [first, second] = captures.map(parseCapture);
  if (!first || !second || first.width !== second.width) return null;
  const maxForeignPixels = first.width * first.height * MAX_FOREIGN_PART;
  let foreignPixels = 0;
  for (const { box } of foreign) {
    const clippedWidth = Math.max(0, Math.min(first.width, box.x + box.w) - Math.max(0, box.x));
    const clippedHeight = Math.max(0, Math.min(first.height, box.y + box.h) - Math.max(0, box.y));
    foreignPixels += clippedWidth * clippedHeight;
    if (foreignPixels > maxForeignPixels) return null;
    paintOver(first, box);
    paintOver(second, box);
  }
  for (const box of hidden) for (const picture of [first, second]) paintOver(picture, box);
  return differsByCursorOnly(first, second) ? first : null;
}

/** A field with the focus shows a blinking cursor, which is narrower than any letter that could give something away. */
function differsByCursorOnly(first: Picture, second: Picture) {
  if (first.height !== second.height) return false;
  const rowBytes = first.width * 4;
  let [left, right, top, bottom] = [Infinity, -1, -1, -1];
  for (let row = 0; row < first.height; row += 1) {
    const [start, end] = [row * rowBytes, (row + 1) * rowBytes];
    if (first.pixels.compare(second.pixels, start, end, start, end) === 0) continue;
    if (top < 0) top = row;
    bottom = row;
    if (bottom - top >= MAX_CURSOR.h) return false;
    for (let offset = 0; offset < rowBytes; offset += 4) {
      if (first.pixels.readUInt32LE(start + offset) === second.pixels.readUInt32LE(start + offset)) continue;
      left = Math.min(left, offset / 4);
      right = Math.max(right, offset / 4);
    }
    if (right - left >= MAX_CURSOR.w) return false;
  }
  return true;
}

function paintOver({ width, height, pixels }: Picture, { x, y, w, h }: Box) {
  const [left, right] = [Math.max(0, x), Math.min(width, x + w)];
  if (left >= right) return;
  for (let row = Math.max(0, y); row < Math.min(height, y + h); row += 1) {
    pixels.fill(0, (row * width + left) * 4, (row * width + right) * 4);
  }
}

/** With the converter of macOS, so there is no new dependency. The files stay in the private folder. */
export async function toJpeg(picture: Picture, folder: string, signal: AbortSignal) {
  const [png, jpeg] = [path.join(folder, 'screen.png'), path.join(folder, 'screen.jpg')];
  try {
    await writeFile(png, encodePng(toOpaque(picture)), { mode: 0o600 });
    const options = ['-s', 'format', 'jpeg', '-s', 'formatOptions', '75'];
    await run('/usr/bin/sips', [...options, png, '--out', jpeg], { env: {}, timeout: 20_000, signal });
    return await readFile(jpeg);
  } finally {
    await Promise.all([png, jpeg].map((file) => rm(file, { force: true })));
  }
}

function toOpaque({ width, height, pixels }: Picture): Picture {
  const colours = Buffer.alloc(width * height * 3);
  for (let index = 0; index < width * height; index += 1) {
    colours[index * 3] = pixels[index * 4] ?? 0;
    colours[index * 3 + 1] = pixels[index * 4 + 1] ?? 0;
    colours[index * 3 + 2] = pixels[index * 4 + 2] ?? 0;
  }
  return { width, height, channels: 3, pixels: colours };
}
