export interface FrameRef { t: number; offset: number; length: number }
/** Frame on screen at `t`, or -1 before the first. */
export function frameAt(frames: readonly FrameRef[], t: number): number {
  let lo = 0, hi = frames.length - 1, at = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (frames[mid]!.t <= t) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  return at;
}
export interface Chunk { first: number; last: number; offset: number; length: number }
export const CHUNK_FRAMES = 32;
/** The run of frames fetched together with frame `i`: one Range request instead of 32. */
export function chunkOf(frames: readonly FrameRef[], i: number): Chunk {
  const first = Math.floor(i / CHUNK_FRAMES) * CHUNK_FRAMES, last = Math.min(frames.length - 1, first + CHUNK_FRAMES - 1);
  const a = frames[first]!, z = frames[last]!;
  return { first, last, offset: a.offset, length: z.offset + z.length - a.offset };
}
