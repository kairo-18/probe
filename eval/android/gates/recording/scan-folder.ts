// Looks for planted secrets in everything below a folder and returns counts, never a name, a path or a piece of text.
// What it cannot read is counted, because a file that was not searched is not a clean one.
import { type FileHandle, open, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { failIf } from '../gate.ts';
import { type TypeOf, isCount, shape } from '../shape.ts';
import { type CanarySet, hasBars, listNeedles } from './canary.ts';
import { decodePng, isPng } from './png.ts';

const CHUNK_BYTES = 4 * 1024 * 1024;
/** Longer than any needle, so that one across two chunks is found. */
const OVERLAP = 128;
/** Compressed or encoded: the bytes of a secret in it look different. By the first bytes, after an offset. */
const OPAQUE: [offset: number, magic: string][] = [
  [0, '1f8b'], // gzip
  [0, '504b0304'], // zip, APK
  [0, '28b52ffd'], // zstd
  [0, '425a68'], // bzip2
  [0, 'fd377a585a00'], // xz
  [0, 'ffd8ff'], // JPEG
  [0, '47494638'], // GIF
  [8, '57454250'], // WebP
  [4, '66747970'], // MP4, HEIC, AVIF
  [0, '1a45dfa3'], // WebM
  [0, '25504446'], // PDF
];

export const isScan = shape({
  files: isCount,
  emptyFiles: isCount,
  bytes: isCount,
  pictures: isCount,
  /** Links, special files, compressed files and pictures other than plain PNG. */
  unreadable: isCount,
  textHits: isCount,
  barHits: isCount,
  textControls: isCount,
  barControls: isCount,
});
export type Scan = TypeOf<typeof isScan>;

export function emptyScan(): Scan {
  const found = { textHits: 0, barHits: 0, textControls: 0, barControls: 0 };
  return { files: 0, emptyFiles: 0, bytes: 0, pictures: 0, unreadable: 0, ...found };
}

/** Zero hits count only where the search could read everything and found what was planted for it to find. */
export function judgeScan(scan: Scan, place: string, { needsBars = false } = {}) {
  const { unreadable, textHits, barHits, textControls, barControls } = scan;
  return [
    ...failIf(textHits + barHits > 0, `a planted secret was found in ${place}`),
    ...failIf(unreadable > 0, `unknown: ${place} holds files that cannot be searched`),
    ...failIf(textControls === 0 || (needsBars && barControls === 0), `unknown: the control was not found in ${place}`),
  ];
}

/** A place that holds only the controls was never used, so finding no secret there says nothing. */
export function judgeContent({ files, emptyFiles, textControls, barControls }: Scan, place: string) {
  return failIf(files - emptyFiles <= textControls + barControls, `unknown: ${place} was empty`);
}

export async function scanFolder(folder: string, canaries: CanarySet): Promise<Scan> {
  const scan = emptyScan();
  const secrets = canaries.texts.map(listNeedles);
  const control = listNeedles(canaries.controlText);
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    scan.textHits += secrets.filter((needles) => contains(entry.name, needles)).length;
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) {
      scan.unreadable += 1;
      continue;
    }
    scan.files += 1;
    const file = path.join(entry.parentPath, entry.name);
    const found = await searchFile(file, [control, ...secrets]).catch(() => null);
    if (!found || found.isOpaque) scan.unreadable += 1;
    if (!found) continue;
    scan.bytes += found.bytes;
    scan.emptyFiles += found.bytes === 0 ? 1 : 0;
    scan.textControls += found.isFound[0] ? 1 : 0;
    scan.textHits += found.isFound.slice(1).filter(Boolean).length;
    if (found.isPng) await scanPicture(file, canaries, scan);
  }
  return scan;
}

async function scanPicture(file: string, { bars, controlBars }: CanarySet, scan: Scan) {
  scan.pictures += 1;
  try {
    const picture = decodePng(await readFile(file));
    scan.barHits += bars.filter((item) => hasBars(picture, item)).length;
    scan.barControls += hasBars(picture, controlBars) ? 1 : 0;
  } catch {
    scan.unreadable += 1;
  }
}

type Needles = ReturnType<typeof listNeedles>;

/** In pieces: a database or a recording can be larger than memory. */
async function searchFile(file: string, wanted: Needles[]) {
  await using handle: FileHandle = await open(file, 'r');
  const { size } = await handle.stat();
  const buffer = Buffer.alloc(Math.min(Math.max(size, 1), CHUNK_BYTES));
  const isFound = wanted.map(() => false);
  let [bytes, tail, isOpaque, isPicture] = [0, '', false, false];
  for (;;) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, bytes);
    if (bytesRead === 0) return { bytes, isFound, isOpaque, isPng: isPicture };
    const chunk = buffer.subarray(0, bytesRead);
    if (bytes === 0) [isOpaque, isPicture] = [isEncoded(chunk), isPng(chunk)];
    const text = tail + chunk.toString('latin1');
    for (const [index, needles] of wanted.entries()) isFound[index] ||= contains(text, needles);
    tail = text.slice(-OVERLAP);
    bytes += bytesRead;
  }
}

function contains(text: string, { anyCase, exact }: Needles) {
  const lower = text.toLowerCase();
  return anyCase.some((needle) => lower.includes(needle)) || exact.some((needle) => text.includes(needle));
}

function isEncoded(start: Buffer) {
  return OPAQUE.some(([offset, magic]) => start.toString('hex', offset, offset + magic.length / 2) === magic);
}
