import { setTimeout as delay } from 'node:timers/promises';
import type { AndroidScreen } from '../device.ts';
import { isSameScreen } from './screen-changes.ts';
import { NoVisibleEffect, StillChanging } from './unsettled.ts';

const POLL_MS = 200;
const LAUNCH_QUIET_MS = 4_000;
const LAUNCH_LIMIT_MS = 60_000;
const QUIET_MS = 1_000;
/** While exploring. What comes later is noticed before the next action, and the tester goes on from there. */
const SHORTEST_HORIZON_MS = 3_000;
/** In a replay nobody looks again, so an effect that comes later would be credited to the next action. */
export const REPLAY_HORIZON_MS = 7_000;
/** Long enough for a message that leaves by itself, which takes 4 to 7 s and is noticed up to 3 s later. */
const LONGEST_HORIZON_MS = 30_000;
/** An effect seen at this many ms could be followed by another one, so the wait goes on for a multiple of it. */
const HORIZON_FACTOR = 3;
const FIRST_EFFECT_LIMIT_MS = 6_500;
/** While exploring. A list follows the finger, so a swipe that did nothing so far is at the end. */
export const FIRST_SWIPE_EFFECT_MS = 2_000;
const CLEARANCE_WATCH_MS = 20_000;

export interface Clock {
  now(): number;
  sleep(durationMs: number, signal: AbortSignal): Promise<void>;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  sleep: (durationMs, signal) => delay(durationMs, undefined, { signal }),
};

export interface ScreenWatch {
  read: () => Promise<AndroidScreen>;
  clock: Clock;
  signal: AbortSignal;
}

/** Waits until the start screen can be used and stays still. A screen that moves by itself cannot show an effect. */
export async function settleLaunch(
  watch: ScreenWatch,
  first: AndroidScreen,
  limitMs = LAUNCH_LIMIT_MS,
): Promise<AndroidScreen> {
  const startedAt = watch.clock.now();
  let latest = first;
  let changedAt = startedAt;
  while (true) {
    const sampledAt = watch.clock.now();
    const screen = await watch.read();
    if (!isSameScreen(latest, screen)) changedAt = watch.clock.now();
    latest = screen;
    if (isUsable(screen) && sampledAt - changedAt >= LAUNCH_QUIET_MS) return screen;
    if (watch.clock.now() - startedAt >= limitMs)
      throw new Error(`The screen did not become usable and still within ${limitMs / 1000} s.`);
    await watch.clock.sleep(POLL_MS, watch.signal);
  }
}

/** A splash screen has nothing to press. */
function isUsable(screen: AndroidScreen) {
  return screen.nodes.some(({ enabled, clickable, box }) => enabled && clickable && box.w > 0 && box.h > 0);
}

export interface Patience {
  shortestMs?: number;
  firstEffectMs?: number;
}

/**
 * Waits for an effect, then for anything that may follow it: an optimistic value can be corrected later.
 * `knownSlowestMs` is the latest change this action caused before, so a repeat never waits less.
 */
export async function settleEffect(
  watch: ScreenWatch,
  before: AndroidScreen,
  knownSlowestMs: number,
  { shortestMs = SHORTEST_HORIZON_MS, firstEffectMs = FIRST_EFFECT_LIMIT_MS }: Patience = {},
) {
  const startedAt = watch.clock.now();
  let latest = before;
  let changedAt: number | undefined;
  let slowestMs = knownSlowestMs;
  const passing = new Set<string>();
  while (true) {
    const sampledAt = watch.clock.now();
    const screen = await watch.read();
    if (!isSameScreen(latest, screen)) {
      changedAt = watch.clock.now();
      slowestMs = Math.max(slowestMs, changedAt - startedAt);
      for (const text of textsOnlyIn(screen, before)) passing.add(text);
    }
    latest = screen;
    const horizonMs = Math.min(LONGEST_HORIZON_MS, Math.max(shortestMs, slowestMs * HORIZON_FACTOR));
    if (changedAt !== undefined && changedAt - startedAt >= LONGEST_HORIZON_MS)
      throw new StillChanging('The screen kept changing for too long to check reliably.');
    if (changedAt === undefined) {
      if (sampledAt - startedAt >= firstEffectMs) throw new NoVisibleEffect('The action had no visible effect.');
    } else if (sampledAt - startedAt >= horizonMs && sampledAt - changedAt >= QUIET_MS) break;
    await watch.clock.sleep(POLL_MS, watch.signal);
  }
  if (latest.nodes.length === 0) throw new Error('The screen has no readable controls after the action.');
  if (isSameScreen(before, latest)) throw noLastingEffect([...passing]);
  return { screen: latest, slowestMs };
}

function textsOnlyIn(screen: AndroidScreen, before: AndroidScreen) {
  const known = new Set(before.nodes.map(({ text }) => text));
  return screen.nodes.map(({ text }) => text).filter((text) => text && !known.has(text));
}

/** An app often explains a refusal in a message that goes away by itself. */
function noLastingEffect(texts: string[]) {
  const passing = texts.slice(0, 3);
  const shown = passing.map((text) => JSON.stringify(text)).join(', ');
  const detail = shown && ` For a moment the screen showed ${shown}.`;
  return new NoVisibleEffect('The action had no lasting visible effect.' + detail, passing);
}

/** A result can still be on its way, so a verdict waits longer than the next action does. */
export async function watchForLateChange(watch: ScreenWatch, isUnchanged: (screen: AndroidScreen) => boolean) {
  const startedAt = watch.clock.now();
  while (true) {
    const sampledAt = watch.clock.now();
    if (!isUnchanged(await watch.read())) throw new Error('The screen changed again after it had settled.');
    if (sampledAt - startedAt >= CLEARANCE_WATCH_MS) return;
    await watch.clock.sleep(POLL_MS, watch.signal);
  }
}
