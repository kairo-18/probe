import { createStore } from './store.ts';

/** Replay position in ms. Kept apart from the rest of the UI because it changes on every animation frame. */
export const player = createStore<{ rt: number; playing: boolean; speed: number }>({ rt: 0, playing: false, speed: 1 });

let raf = 0, last = 0, endOf: () => number = () => 0;
export const setEnd = (fn: () => number): void => { endOf = fn; };
function frame(now: number): void {
  const s = player.get();
  if (!s.playing) { raf = 0; return; }
  const end = endOf(), rt = s.rt + Math.min(250, now - last) * s.speed;
  last = now;
  if (rt >= end) { raf = 0; player.set({ rt: end, playing: false }); return; }
  player.set({ rt });
  raf = requestAnimationFrame(frame);
}
export function play(): void {
  const s = player.get();
  player.set({ playing: true, rt: s.rt >= endOf() - 200 ? 0 : s.rt });
  last = performance.now();
  if (!raf) raf = requestAnimationFrame(frame);
}
export const pause = (): void => { if (player.get().playing) player.set({ playing: false }); };
export const togglePlay = (): void => { if (player.get().playing) pause(); else play(); };
export const seek = (rt: number): void => player.set({ rt: Math.max(0, rt), playing: false });
