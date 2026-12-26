import type { Box } from '@probe/contract';

export interface Fit { k: number; ox: number; oy: number }
/** Scale a page into its container. Centred, or against the top edge. */
export function fit(w: number, h: number, W: number, H: number, top = false): Fit {
  if (!w || !h) return { k: 0, ox: 0, oy: 0 };
  const k = Math.min(w / W, h / H);
  return { k, ox: Math.round((w - W * k) / 2), oy: top ? 0 : Math.round((h - H * k) / 2) };
}

const PAD = 6;
export interface Overlay {
  box: Box; border: number;
  cursor: { x: number; y: number; size: number };
  tag: { x: number; y: number; size: number };
}
/** Everything drawn over the page, in page pixels, so that it keeps its size on screen at any scale. */
export function overlay(b: Box, tag: string, k: number, W: number, H: number, pointer?: { x: number; y: number } | null): Overlay {
  const big = 1 / Math.max(k, 0.2);
  const size = Math.min(11.5 * big, 40, (W - 16) / (tag.length * 0.62 + 1.4));
  const cs = Math.min(26 * big, 90);
  const above = b.y + b.h + PAD + size * 2.2 > H;
  const width = tag.length * size * 0.62 + size * 1.3;
  const p = pointer ?? { x: b.x + b.w * 0.62, y: b.y + b.h * 0.6 };
  return {
    box: { x: b.x - PAD, y: b.y - PAD, w: b.w + PAD * 2, h: b.h + PAD * 2 },
    border: Math.max(2, 1.8 * big),
    cursor: { x: p.x - cs / 2, y: p.y - cs / 2, size: cs },
    tag: { x: Math.max(6, Math.min(b.x - PAD, W - width - 6)), y: Math.max(6, above ? b.y - PAD - size * 1.75 : Math.min(b.y + b.h + PAD + 6, H - size * 2)), size },
  };
}
