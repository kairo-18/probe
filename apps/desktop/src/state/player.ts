import { createStore } from './store.ts';

/** A frame after a long pause, such as a hidden window, must not jump ahead. */
const MAX_FRAME_MS = 250;
/** This close to the end, playing starts over. */
const END_MARGIN_MS = 200;

export interface Playback {
  positionMs: number;
  playing: boolean;
  speed: number;
}

/** Replay position. Kept apart from the rest of the UI because it changes on every animation frame. */
export const player = createStore<Playback>({ positionMs: 0, playing: false, speed: 1 });

let animationFrame = 0;
let lastFrameAt = 0;
let getRecordingEnd: () => number = () => 0;
export const setRecordingEnd = (getEnd: () => number): void => {
  getRecordingEnd = getEnd;
};

function advancePlayback(now: number): void {
  const { playing, positionMs, speed } = player.get();
  if (!playing) {
    animationFrame = 0;
    return;
  }
  const end = getRecordingEnd();
  if (!Number.isFinite(positionMs) || !Number.isFinite(end)) {
    animationFrame = 0;
    player.set({ positionMs: 0, playing: false });
    return;
  }
  const nextPosition = positionMs + Math.min(MAX_FRAME_MS, now - lastFrameAt) * speed;
  lastFrameAt = now;
  if (nextPosition >= end) {
    animationFrame = 0;
    player.set({ positionMs: end, playing: false });
    return;
  }
  player.set({ positionMs: nextPosition });
  animationFrame = requestAnimationFrame(advancePlayback);
}

export function play(): void {
  const { positionMs } = player.get();
  const isAtEnd = positionMs >= getRecordingEnd() - END_MARGIN_MS;
  player.set({ playing: true, positionMs: isAtEnd ? 0 : positionMs });
  lastFrameAt = performance.now();
  if (!animationFrame) animationFrame = requestAnimationFrame(advancePlayback);
}

export const pause = (): void => {
  if (player.get().playing) player.set({ playing: false });
};

export const togglePlay = (): void => {
  if (player.get().playing) pause();
  else play();
};

export const seek = (positionMs: number): void =>
  player.set({ positionMs: Number.isFinite(positionMs) ? Math.max(0, positionMs) : 0, playing: false });
