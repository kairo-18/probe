import { lastIndexAtOrBefore } from './binary-search.ts';

export interface FrameRef {
  t: number;
  offset: number;
  length: number;
}

/** Frame on screen at `time`, or -1 before the first. */
export const frameAt = (frames: readonly FrameRef[], time: number): number => lastIndexAtOrBefore(frames, time);

/** A run of frames that is fetched together: a range of indices and of bytes. */
export interface Chunk {
  first: number;
  last: number;
  offset: number;
  length: number;
}
export const CHUNK_FRAMES = 32;
/** The run that contains a frame: one Range request instead of 32. */
export function chunkOf(frames: readonly FrameRef[], frameIndex: number): Chunk {
  const first = Math.floor(frameIndex / CHUNK_FRAMES) * CHUNK_FRAMES;
  const last = Math.min(frames.length - 1, first + CHUNK_FRAMES - 1);
  const { offset } = frames[first]!;
  const lastFrame = frames[last]!;
  return { first, last, offset, length: lastFrame.offset + lastFrame.length - offset };
}
