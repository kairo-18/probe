import type { Severity } from '@probe/contract';
import { SEV_COLOR, SEV_RANK } from './format.ts';

export interface TickIn { t: number; kind: 'act' | 'obs'; severity?: Severity }
export interface Tick { x: number; h: 25 | 50 | 100; c: string }

const DENSE = 300;
const BUCKETS = 400;

/**
 * Recording marks. `total` and `upTo` are ms; past `upTo` ordinary marks fade.
 * Dense strips keep one ordinary mark per slot; bug marks are never dropped.
 */
export function ticks(items: readonly TickIn[], total: number, upTo?: number): Tick[] {
  const out: Tick[] = [], bugs: Tick[] = [];
  const dense = items.length > DENSE;
  const slots = new Map<number, Tick>();
  for (const e of items) {
    const x = Math.min(100, Math.round((e.t / total) * 10000) / 100);
    if (e.severity) { bugs.push({ x, h: 100, c: SEV_COLOR[e.severity] }); continue; }
    const tick: Tick = { x, h: e.kind === 'obs' ? 25 : 50, c: upTo !== undefined && e.t > upTo ? 'var(--line2)' : 'var(--tx3)' };
    if (!dense) { out.push(tick); continue; }
    const slot = Math.floor((x / 100) * BUCKETS), had = slots.get(slot);
    if (!had) { slots.set(slot, tick); out.push(tick); } else if (tick.h > had.h) had.h = tick.h;
  }
  return out.concat(bugs);
}

/** Time marks under the replay lanes, spread out when the lane is too narrow for the design's spacing. */
export function marks(end: number, width = Infinity): number[] {
  const s = end / 1000, wanted = s > 3600 ? 600 : s > 900 ? 300 : s > 240 ? 60 : s > 100 ? 15 : 10;
  const gap = [10, 15, 30, 60, 120, 300, 600, 1800, 3600].find((g) => g >= wanted && (g / s) * width >= 44) ?? 3600;
  return Array.from({ length: Math.floor((s * 0.96) / gap) + 1 }, (_, j) => j * gap * 1000);
}

export const worst = (a: Severity | undefined, b: Severity): Severity => (a && SEV_RANK[a] <= SEV_RANK[b] ? a : b);
