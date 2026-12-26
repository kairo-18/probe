import type { Finding, ProbeEvent, Severity } from '@probe/contract';
import { SEVERITY_COLOR } from './format.ts';

/** A step as far as a recording strip shows it. */
export interface TickSource {
  t: number;
  kind: 'act' | 'obs';
  severity?: Severity;
}

/** One mark, in percent of the strip. */
export interface Tick {
  x: number;
  height: 25 | 50 | 100;
  color: string;
}

/** Above this many steps, marks would overlap: each slot of the strip then keeps one. */
const DENSE_STRIP_STEPS = 300;
const DENSE_STRIP_SLOTS = 400;

/** The steps of a tester with the severity of the bugs found at them. */
export const toTickSources = (steps: readonly ProbeEvent[], findings: ReadonlyMap<string, Finding>): TickSource[] =>
  steps.map(({ t, kind, findingId }) => {
    const finding = findingId ? findings.get(findingId) : undefined;
    return finding ? { t, kind, severity: finding.severity } : { t, kind };
  });

/**
 * Recording marks. `total` and `upTo` are ms; past `upTo` ordinary marks fade.
 * Dense strips keep one ordinary mark per slot; bug marks are never dropped.
 */
export function buildTicks(sources: readonly TickSource[], total: number, upTo = Infinity): Tick[] {
  const ordinaryTicks: Tick[] = [];
  const bugTicks: Tick[] = [];
  for (const { t, kind, severity } of sources) {
    const x = Math.min(100, Math.round((t / total) * 10000) / 100);
    if (severity) bugTicks.push({ x, height: 100, color: SEVERITY_COLOR[severity] });
    else
      ordinaryTicks.push({
        x,
        height: kind === 'obs' ? 25 : 50,
        color: t > upTo ? 'var(--line2)' : 'var(--tx3)',
      });
  }
  const isDense = sources.length > DENSE_STRIP_STEPS;
  return [...(isDense ? keepOnePerSlot(ordinaryTicks) : ordinaryTicks), ...bugTicks];
}

/** The first mark of a slot stays, as high as the highest one there. */
function keepOnePerSlot(ticks: Tick[]): Tick[] {
  const slots = new Map<number, Tick>();
  for (const tick of ticks) {
    const slot = Math.floor((tick.x / 100) * DENSE_STRIP_SLOTS);
    const kept = slots.get(slot);
    if (!kept) slots.set(slot, tick);
    else if (tick.height > kept.height) kept.height = tick.height;
  }
  return [...slots.values()];
}

const MARK_INTERVALS_S = [10, 15, 30, 60, 120, 300, 600, 1800, 3600];
const MIN_MARK_DISTANCE_PX = 44;

/** Time marks under the replay lanes, spread out when the lane is too narrow for the design's spacing. */
export function timeMarks(endMs: number, laneWidth = Infinity): number[] {
  const duration = endMs / 1000;
  const preferred = preferredMarkInterval(duration);
  const interval =
    MARK_INTERVALS_S.find(
      (candidate) => candidate >= preferred && (candidate / duration) * laneWidth >= MIN_MARK_DISTANCE_PX,
    ) ?? 3600;
  const count = Math.floor((duration * 0.96) / interval) + 1;
  return Array.from({ length: count }, (_, index) => index * interval * 1000);
}

function preferredMarkInterval(duration: number): number {
  if (duration > 3600) return 600;
  if (duration > 900) return 300;
  if (duration > 240) return 60;
  return duration > 100 ? 15 : 10;
}
