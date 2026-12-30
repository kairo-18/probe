import { isDeepStrictEqual } from 'node:util';
import type { AndroidAction, AndroidJourney, Box } from '@probe/contract';
import type { AndroidDevice, AndroidScreen } from '../device.ts';
import type { ControlGuard } from '../guarded-controls.ts';
import { asksForPresence, controlsNamed, findControl, NOT_ON_SCREEN, withoutNumber } from './find-control.ts';
import { isSameScreen } from './screen-changes.ts';
import { digestStart } from './start-screen.ts';
import { HIDDEN_TEXT, controlsShowing, isOpen, requireNotHidden } from './shown-words.ts';
import {
  FIRST_SWIPE_EFFECT_MS,
  type Patience,
  type Clock,
  type ScreenWatch,
  REPLAY_HORIZON_MS,
  settleEffect,
  settleLaunch,
  systemClock,
  watchForLateChange,
} from './settle.ts';
import { ChangedByItself, NoVisibleEffect } from './unsettled.ts';
import { untilStopped } from './until-stopped.ts';

/** A system screen can open on top of another one. */
const MAX_RETREAT = 2;
const [RETREAT_LIMIT_MS, RETREAT_PAUSE_MS] = [15_000, 500];

const OTHER_DATA =
  'The app started with another first screen than when this was found. Its server can keep what earlier runs did, which a reset command would undo. Or the screen shows something that changes by itself, such as the time. Private text on it can only be compared until Probe closes.';

type JourneyCheck = AndroidJourney['check'];

/** One action with the settled screens around it. */
interface Step {
  action: AndroidAction;
  before: AndroidScreen;
  after: AndroidScreen;
}

export interface ReplayConditions {
  /** The digest of the first screen, when another one means other data. */
  start?: string;
  /** The names of a control can be others than when it was found. */
  guard?: ControlGuard;
}

/**
 * Runs actions on a device and compares text. An action counts only when its effect was seen and settled.
 * After one that did not, the state of the app is unknown and everything but `reset` is refused.
 */
export class AndroidRunner {
  private readonly device: AndroidDevice;
  private readonly signal: AbortSignal;
  private readonly checkpoint: () => Promise<void>;
  private readonly watch: ScreenWatch;
  private readonly slowestEffects = new Map<string, number>();
  private settled: AndroidScreen | null = null;
  private isBusy = false;
  private hasCheckpointFailed = false;

  constructor(device: AndroidDevice, signal: AbortSignal, checkpoint: () => Promise<void>, clock: Clock = systemClock) {
    this.device = device;
    this.signal = signal;
    this.checkpoint = checkpoint;
    this.watch = { read: () => untilStopped(signal, () => device.read({ withPicture: false })), clock, signal };
  }

  reset(): Promise<AndroidScreen> {
    return this.oneAtATime(async () => this.photograph(await this.resetNow()));
  }

  act(action: AndroidAction): Promise<AndroidScreen> {
    return this.oneAtATime(async () => this.photograph(await this.actNow(action, exploringPatience(action))));
  }

  /** Throws when the settled screen is no longer the one that a person would see. */
  confirmScreen(): Promise<void> {
    return this.oneAtATime(async () => {
      await this.passCheckpoint();
      await this.confirmStillSettled();
    });
  }

  /** Compares the last settled screen, not a new reading that may be half way through a change. */
  check(check: JourneyCheck) {
    return compare(this.settledScreen(), check);
  }

  /** False after anything that leaves open what the app received. */
  get isSettled() {
    return this.settled !== null;
  }

  /**
   * Goes on from the screen as it is now, for exploring only. A replay never does this: it runs the kept actions
   * from a clean start, so an effect that was missed here can make a bug unverified but never verified.
   */
  acceptCurrentScreen(): Promise<AndroidScreen> {
    return this.oneAtATime(async () => {
      await this.passCheckpoint();
      this.settled = await settleLaunch(this.watch, await this.watch.read());
      return this.photograph(this.settled);
    });
  }

  /** Back to what was there before an action led out of the app, or to a screen that Probe does not read. */
  retreat(before: AndroidScreen): Promise<AndroidScreen | null> {
    return this.oneAtATime(async () => {
      if (!this.device.pressBack) return null;
      for (let presses = 1; presses <= MAX_RETREAT; presses++) {
        await this.passCheckpoint();
        await untilStopped(this.signal, async () => this.device.pressBack?.());
        const screen = await this.readRestingScreen();
        if (!screen) continue;
        if (!isSameScreen(before, screen)) return null;
        this.settled = screen;
        return this.photograph(screen);
      }
      return null;
    });
  }

  /** Null when the way back led to nothing readable. It takes a moment, in which the old screen can still be there. */
  private async readRestingScreen() {
    const { clock, read } = this.watch;
    const startedAt = clock.now();
    while (clock.now() - startedAt < RETREAT_LIMIT_MS) {
      try {
        return await settleLaunch(this.watch, await read(), Math.max(1, startedAt + RETREAT_LIMIT_MS - clock.now()));
      } catch {
        this.signal.throwIfAborted();
      }
      await clock.sleep(RETREAT_PAUSE_MS, this.signal);
    }
    return null;
  }

  /**
   * `completed` counts the attempts that gave an answer. The bug is absent only if all did and none reproduced it.
   * Rejects when the run is stopped.
   */
  replay(
    journey: AndroidJourney,
    originalActual: string,
    attempts: number,
    conditions: ReplayConditions = {},
  ): Promise<{ reproduced: number; completed: number; note: string | null }> {
    return this.oneAtATime(() => this.replayAll(journey, originalActual, attempts, conditions));
  }

  private async replayAll(
    journey: AndroidJourney,
    originalActual: string,
    attempts: number,
    conditions: ReplayConditions,
  ) {
    assertCanReplay(journey, originalActual, attempts);
    let [reproduced, completed] = [0, 0];
    let note: string | null = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const isReproduced = await this.replayOnce(journey, originalActual, conditions);
        completed++;
        if (isReproduced) reproduced++;
      } catch (error) {
        // A stopped run or a failed pause is not an answer about the bug.
        if (this.signal.aborted || this.hasCheckpointFailed) throw error;
        note ??= `Attempt ${attempt} was inconclusive: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    return { reproduced, completed, note };
  }

  /** True when the reported text came back, false when the expected one did. Anything else throws the reason. */
  private async replayOnce(
    journey: AndroidJourney,
    originalActual: string,
    { start, guard }: ReplayConditions,
  ): Promise<boolean> {
    const steps: Step[] = [];
    let before = await this.resetNow();
    if (start && digestStart(before) !== start) throw new Error(OTHER_DATA);
    for (const action of journey.actions) {
      guard?.(action, before);
      const after = await this.replayAction(action, before);
      if (!after) continue;
      steps.push({ action, before, after });
      before = after;
    }
    const { actual, matches } = this.check(journey.check);
    if (steps.length === 0) throw new Error('None of the replayed actions had a visible effect.');
    assertTextFollowedActions(steps, journey.check);
    if (actual !== originalActual && !matches)
      throw new Error('The checked text is neither the reported one nor the expected one.');
    const isReproduced = actual === originalActual;
    this.settled = null;
    // Clearing a bug is the costly mistake, so then nothing at all may change. A reported text only has to stay.
    await watchForLateChange(this.watch, (screen) =>
      isReproduced ? compare(screen, journey.check).actual === actual : isSameScreen(before, screen),
    );
    // A sign-in that ended on the way can look like a bug, and like a corrected one.
    await untilStopped(this.signal, async () => this.device.confirmUser?.());
    return isReproduced;
  }

  /**
   * Null for a swipe that left the screen as it was. At the end of a list that is all it can do, and leaving it out
   * of the journey would hide a swipe that was lost, or one that should have refreshed the screen.
   */
  private async replayAction(action: AndroidAction, before: AndroidScreen) {
    try {
      return await this.actNow(action, { shortestMs: REPLAY_HORIZON_MS });
    } catch (error) {
      if (!isScroll(action) || !(error instanceof NoVisibleEffect)) throw error;
      this.settled = before;
      return null;
    }
  }

  private async resetNow() {
    await this.passCheckpoint();
    this.settled = null;
    const first = await untilStopped(this.signal, () => this.device.reset());
    this.settled = await settleLaunch(this.watch, first);
    return this.settled;
  }

  private async actNow(action: AndroidAction, patience: Patience) {
    await this.passCheckpoint();
    const before = await this.confirmStillSettled();
    if ('target' in action && action.target) assertCanUse(before, action.target);
    // From here on the app may have received the action, whatever goes wrong.
    this.settled = null;
    await untilStopped(this.signal, () => this.device.act(action));
    this.settled = await this.settleAfter(action, before, patience);
    return this.settled;
  }

  /** For the recording. Replays do without. A picture of any other screen than the settled one is left out. */
  private async photograph(screen: AndroidScreen): Promise<AndroidScreen> {
    const pictured = await untilStopped(this.signal, () => this.device.read({ withPicture: true })).catch(() => screen);
    this.signal.throwIfAborted();
    return isSameScreen(screen, pictured) ? { ...screen, jpeg: pictured.jpeg } : screen;
  }

  private settledScreen() {
    if (!this.settled) throw new Error('The state of the app is unknown. Reset it first.');
    return this.settled;
  }

  /** A change since the last action has no known cause, and would be mistaken for the effect of the next one. */
  private async confirmStillSettled() {
    const before = this.settledScreen();
    this.settled = null;
    const now = await this.readBeforeAction();
    if (!isSameScreen(before, now)) throw new ChangedByItself('The screen changed by itself since the last action.');
    this.settled = before;
    return before;
  }

  /** The app can have crashed, or the emulator ended, while the tester was thinking. */
  private async readBeforeAction() {
    try {
      return await this.watch.read();
    } catch (error) {
      this.signal.throwIfAborted();
      throw new ChangedByItself(error instanceof Error ? error.message : String(error), { cause: error });
    }
  }

  private async settleAfter(action: AndroidAction, before: AndroidScreen, patience: Patience) {
    const key = JSON.stringify(action);
    const { screen, slowestMs } = await settleEffect(this.watch, before, this.slowestEffects.get(key) ?? 0, patience);
    this.slowestEffects.set(key, slowestMs);
    return screen;
  }

  private async passCheckpoint() {
    this.hasCheckpointFailed = true;
    await untilStopped(this.signal, this.checkpoint);
    this.hasCheckpointFailed = false;
  }

  private async oneAtATime<T>(work: () => Promise<T>): Promise<T> {
    if (this.isBusy) throw new Error('Another action is still running.');
    this.isBusy = true;
    try {
      return await work();
    } finally {
      this.isBusy = false;
    }
  }
}

/** Over a row it does something to that row, and then an effect is due. */
export const isScroll = (action: AndroidAction) => action.kind === 'swipe' && !action.target;

const exploringPatience = (action: AndroidAction): Patience =>
  isScroll(action) ? { firstEffectMs: FIRST_SWIPE_EFFECT_MS } : {};

function compare(screen: AndroidScreen, check: JourneyCheck): { actual: string; matches: boolean; box: Box | null } {
  const { target, expected } = check;
  if (asksForPresence(check)) {
    const [match] = controlsShowing(screen, target);
    return { actual: match ? expected : NOT_ON_SCREEN, matches: !!match, box: match?.box ?? null };
  }
  const control = findControl(screen, target);
  const { text, box } = control;
  if (!isOpen(control)) throw new Error(HIDDEN_TEXT);
  if (!expected || !text) throw new Error('Only a control with visible text can be checked against a text.');
  return { actual: text, matches: text === expected, box };
}

function assertCanUse(screen: AndroidScreen, target: string) {
  if (!findControl(screen, target).enabled) throw new Error(`${JSON.stringify(target)} is disabled.`);
}

function assertCanReplay({ actions, check }: AndroidJourney, originalActual: string, attempts: number) {
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error('A replay needs at least one attempt.');
  if (actions.length === 0) throw new Error('A bug that shows without any action cannot be replayed.');
  if (!originalActual || originalActual === check.expected)
    throw new Error('A replay needs a reported text that differs from the expected one.');
}

/**
 * The last action must have changed the checked text, and so must equal taps right before it.
 * Otherwise a lost action beside an unrelated change would leave a text that looks corrected.
 */
function assertTextFollowedActions(steps: Step[], check: JourneyCheck) {
  const last = steps.at(-1);
  for (const { action, before, after } of steps.toReversed()) {
    const isRepeatedTap = action.kind === 'tap' && isDeepStrictEqual(action, last?.action);
    if (action !== last?.action && !isRepeatedTap) return;
    if (!hasTextChanged(before, after, check))
      throw new Error('An action did not change the checked text, so it may have been lost.');
  }
}

/** A control that was not on the screen before has no old text that could be mistaken for a result. */
function hasTextChanged(before: AndroidScreen, after: AndroidScreen, check: JourneyCheck) {
  const { target } = check;
  if (asksForPresence(check))
    return controlsShowing(before, target).length === 0 || controlsShowing(after, target).length === 0;
  const beforeMatches = controlsNamed(before, target);
  if (beforeMatches.length === 0) {
    requireNotHidden(before, withoutNumber(target));
    return true;
  }
  if (beforeMatches.length > 1) return true;
  const controlBefore = beforeMatches[0]!;
  if (!isOpen(controlBefore)) throw new Error(HIDDEN_TEXT);
  const textBefore = controlBefore.text;
  return controlsNamed(after, target).every(({ text }) => text !== textBefore);
}
