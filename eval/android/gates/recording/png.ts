// Just enough PNG to look at the pixels of a screenshot: 8 bits per channel, RGB or RGBA, not interlaced. That is what
// Android's screenshots are. Anything else is refused, and a refused picture counts as not searched.
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PIXELS = 40_000_000;

export interface Picture {
  width: number;
  height: number;
  channels: 3 | 4;
  /** Rows from the top, without padding. */
  pixels: Buffer;
}

export function isPng(bytes: Buffer) {
  return bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE);
}

export function decodePng(bytes: Buffer): Picture {
  const { header, data } = readChunks(bytes);
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const [depth, colour, , , interlace] = header.subarray(8);
  const channels = colour === 2 ? 3 : colour === 6 ? 4 : null;
  if (!width || !height || depth !== 8 || !channels || interlace !== 0 || width * height > MAX_PIXELS)
    throw new Error('Unsupported PNG');
  const stride = width * channels;
  const expected = (stride + 1) * height;
  const raw = inflateSync(data, { maxOutputLength: expected });
  if (raw.length !== expected) throw new Error('Incomplete PNG');
  const pixels = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row += 1) unfilterRow(raw, pixels, { row, stride, channels });
  return { width, height, channels, pixels };
}

/** For simulations and tests. */
export function encodePng({ width, height, channels, pixels }: Picture) {
  const stride = width * channels;
  const rows = Array.from({ length: height }, (_, row) => [
    Buffer.from([0]),
    pixels.subarray(row * stride, (row + 1) * stride),
  ]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, channels === 3 ? 2 : 6, 0, 0, 0], 8);
  const data = deflateSync(Buffer.concat(rows.flat()));
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
}

function chunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const frame = Buffer.alloc(8);
  frame.writeUInt32BE(data.length, 0);
  frame.writeUInt32BE(crc32(body), 4);
  return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)]);
}

function readChunks(bytes: Buffer) {
  let header: Buffer = Buffer.alloc(0);
  const data: Buffer[] = [];
  let offset = SIGNATURE.length;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR' && body.length === 13) header = body;
    if (type === 'IDAT') data.push(body);
    if (type === 'IEND' && header.length > 0) return { header, data: Buffer.concat(data) };
    offset += length + 12;
  }
  throw new Error('Incomplete PNG');
}

/** Each row is stored as its difference to the left, upper or upper left neighbour. */
function unfilterRow(raw: Buffer, pixels: Buffer, place: { row: number; stride: number; channels: number }) {
  const { row, stride, channels } = place;
  const source = row * (stride + 1);
  const target = row * stride;
  const filter = raw[source] ?? 0;
  if (filter > 4) throw new Error('Unsupported PNG');
  for (let index = 0; index < stride; index += 1) {
    const left = index >= channels ? (pixels[target + index - channels] ?? 0) : 0;
    const above = row > 0 ? (pixels[target + index - stride] ?? 0) : 0;
    const aboveLeft = row > 0 && index >= channels ? (pixels[target + index - stride - channels] ?? 0) : 0;
    const predicted = predict(filter, left, above, aboveLeft);
    pixels[target + index] = ((raw[source + 1 + index] ?? 0) + predicted) & 0xff;
  }
}

function predict(filter: number, left: number, above: number, aboveLeft: number) {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return above;
  if (filter === 3) return (left + above) >> 1;
  const [toLeft, toAbove, toAboveLeft] = [
    Math.abs(above - aboveLeft),
    Math.abs(left - aboveLeft),
    Math.abs(left + above - 2 * aboveLeft),
  ];
  if (toLeft <= toAbove && toLeft <= toAboveLeft) return left;
  return toAbove <= toAboveLeft ? above : aboveLeft;
}
