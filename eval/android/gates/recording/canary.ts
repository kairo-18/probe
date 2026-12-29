// Made-up secrets that a run plants and then looks for. They are random, so finding one means that it leaked, and only
// this format is accepted, so nobody can hand a real secret to the search.
import { randomBytes, randomInt } from 'node:crypto';
import { type TypeOf, isCount, listOf, matches, shape } from '../shape.ts';
import type { Picture } from './png.ts';

const PREFIX = 'probe-canary-';
const BAR_COUNT = 10;
/** Black, red, green, yellow, blue, magenta, cyan, white: one bit per channel survives scaling and compression. */
const COLOUR_COUNT = 8;
const MIN_BAR_WIDTH = 2;

const isText = (value: unknown): value is string => matches(value, /^probe-canary-[\da-f]{32}$/);
const isBars = (value: unknown): value is number[] =>
  listOf(isCount, BAR_COUNT)(value) &&
  value.length === BAR_COUNT &&
  value.every((colour, index) => colour < COLOUR_COUNT && colour !== value[index - 1]);

export const isCanarySet = shape({
  /** Must never be found. */
  texts: listOf(isText, 1000),
  /** Rows of coloured bars, because a text search cannot read a picture. */
  bars: listOf(isBars, 1000),
  /** Planted into every place on purpose. If the search does not find them there, it proves nothing. */
  controlText: isText,
  controlBars: isBars,
});
export type CanarySet = TypeOf<typeof isCanarySet>;

export function createCanaryText() {
  return PREFIX + randomBytes(16).toString('hex');
}

export function createCanaryBars() {
  const bars = [randomInt(COLOUR_COUNT)];
  // The next colour is any but the same one.
  while (bars.length < BAR_COUNT) bars.push(((bars.at(-1) ?? 0) + 1 + randomInt(COLOUR_COUNT - 1)) % COLOUR_COUNT);
  return bars;
}

/**
 * What to look for in bytes. Each half counts alone, because a log line or a field can cut a text. Base64 has three
 * forms, one for each position a text can have in it.
 */
export function listNeedles(text: string) {
  const random = text.slice(PREFIX.length);
  const halves = [random.slice(0, 16), random.slice(16)];
  const anyCase = halves.flatMap((half) => {
    const utf16 = Buffer.from(half, 'utf16le');
    return [
      half,
      utf16.toString('latin1'),
      Buffer.from(utf16).swap16().toString('latin1'),
      Buffer.from(half).toString('hex'),
    ];
  });
  const exact = halves.flatMap((half) =>
    [0, 1, 2].map((shift) => {
      const encoded = Buffer.from('_'.repeat(shift) + half).toString('base64');
      // The first and last characters also hold bits of their neighbours.
      return encoded.slice(shift === 0 ? 0 : shift + 1, -4);
    }),
  );
  return { anyCase, exact };
}

/** Looks for the bars in one row after the other, at any scale. A turned picture is not recognised. */
export function hasBars({ width, height, channels, pixels }: Picture, bars: number[]) {
  for (let row = 0; row < height; row += 1) {
    const runs = readRuns(pixels, { from: row * width * channels, width, channels });
    if (runs.some((_, index) => matchesBars(runs.slice(index, index + bars.length), bars))) return true;
  }
  return false;
}

/** For simulations and tests. */
export function drawBars(bars: number[], barWidth: number, height = 4): Picture {
  const row = bars.flatMap((colour) =>
    Array.from({ length: barWidth }, () => [0, 1, 2].map((channel) => (colour & (1 << channel) ? 255 : 0))).flat(),
  );
  const pixels = Buffer.concat(Array.from({ length: height }, () => Buffer.from(row)));
  return { width: bars.length * barWidth, height, channels: 3, pixels };
}

interface Run {
  colour: number;
  length: number;
}

function readRuns(pixels: Buffer, { from, width, channels }: { from: number; width: number; channels: number }) {
  const runs: Run[] = [];
  for (let column = 0; column < width; column += 1) {
    const offset = from + column * channels;
    const bit = (channel: number) => ((pixels[offset + channel] ?? 0) > 127 ? 1 << channel : 0);
    const colour = bit(0) | bit(1) | bit(2);
    const last = runs.at(-1);
    if (last?.colour === colour) last.length += 1;
    else runs.push({ colour, length: 1 });
  }
  return runs;
}

/** The outer bars can melt into a background of their colour, so only the inner ones have to be of one width. */
function matchesBars(runs: Run[], bars: number[]) {
  if (runs.length < bars.length || runs.some(({ colour }, index) => colour !== bars[index])) return false;
  const inner = runs.slice(1, -1).map(({ length }) => length);
  return Math.min(...inner) >= MIN_BAR_WIDTH && Math.max(...inner) <= 2 * Math.min(...inner);
}
