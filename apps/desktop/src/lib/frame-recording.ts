import { client } from '../api/client.ts';
import { chunkOf, type FrameRef } from './frames.ts';

const MAX_CHUNKS_KEPT = 8;
const RELOAD_AFTER_MS = 3000;

/** Recorded frames of one tester, fetched in runs with Range requests. */
export class FrameRecording {
  frames: FrameRef[] = [];
  file: string | null = null;
  /** Fetched runs by their first frame, the least recently used first. */
  readonly #chunks = new Map<number, Promise<ArrayBuffer>>();
  readonly #sessionId: string;
  readonly #testerId: string;
  #loadedAt = 0;

  constructor(sessionId: string, testerId: string) {
    this.#sessionId = sessionId;
    this.#testerId = testerId;
  }

  /** Fetches the list of frames. It grows while the tester runs. */
  async load(): Promise<void> {
    this.#loadedAt = Date.now();
    const { file, frames } = await client().call('session.frames', { id: this.#sessionId, testerId: this.#testerId });
    const hasGrown = this.frames.length > 0 && frames.length !== this.frames.length;
    // The last run may have been fetched while it was still short.
    if (hasGrown) this.#chunks.delete(chunkOf(this.frames, this.frames.length - 1).first);
    this.file = file;
    this.frames = frames;
  }

  isStale(): boolean {
    return Date.now() - this.#loadedAt > RELOAD_AFTER_MS;
  }

  async readJpeg(frameIndex: number): Promise<Blob> {
    const frame = this.frames[frameIndex]!;
    const chunk = chunkOf(this.frames, frameIndex);
    const bytes = await this.#fetchChunk(frameIndex);
    const isInSecondHalf = frameIndex > (chunk.first + chunk.last) / 2;
    const nextChunkStart = chunk.last + 1;
    if (isInSecondHalf && nextChunkStart < this.frames.length) this.#fetchChunk(nextChunkStart).catch(() => {});
    return new Blob([new Uint8Array(bytes, frame.offset - chunk.offset, frame.length)], { type: 'image/jpeg' });
  }

  #fetchChunk(frameIndex: number): Promise<ArrayBuffer> {
    const { first, offset, length } = chunkOf(this.frames, frameIndex);
    let bytes = this.#chunks.get(first);
    if (!bytes) {
      bytes = client().readRange(this.#sessionId, this.file!, offset, length);
      bytes.catch(() => this.#chunks.delete(first));
    }
    // Moved to the end: it is now the most recently used.
    this.#chunks.delete(first);
    this.#chunks.set(first, bytes);
    while (this.#chunks.size > MAX_CHUNKS_KEPT) this.#chunks.delete(this.#chunks.keys().next().value!);
    return bytes;
  }
}
