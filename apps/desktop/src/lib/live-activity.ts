import type { Box, ProbeEvent, StartedAction, Tester } from '@probe/contract';
import { capitalize, ongoingText, testerLine } from './format.ts';
import { testerClock } from './select.ts';

/** How long the pointer takes to reach a target. */
export const GLIDE_MS = 220;
/** The ring that then shows a press. As long as the animation in styles/app.css. */
export const RING_MS = 400;
/** How long the live picture waits, so that the ring starts before the page changes. The tester does not wait. */
export const PICTURE_HOLD_MS = 300;
/** A model usually answers within a few seconds. After this the wait is worth explaining. */
const LONG_WAIT_MS = 10_000;

export interface LiveActivity {
  text: string;
  /** Nothing happened for long: the user may wonder whether it still works. */
  isLongWait: boolean;
  /** Why the tester does what it does, in its own words. */
  remark: string;
}

export interface RunKind {
  isAndroid: boolean;
  /** Follows written steps: there is no model to wait for. */
  isScripted: boolean;
}
const WEB_RUN: RunKind = { isAndroid: false, isScripted: false };

/** The bugs of an Android run are replayed once the tester is done, and no model is asked any more. */
export const isReplayingBug = ({ now }: Pick<Tester, 'now'>): boolean => now === 'Replaying the Android journey';

/** What a tester is busy with. Between two steps that is the model deciding what to do next. */
export function describeActivity(
  tester: Tester,
  lastStep: ProbeEvent | undefined,
  action: StartedAction | undefined,
  now: number,
  run: RunKind = WEB_RUN,
): LiveActivity {
  const isLatest = !!action && action.k >= (lastStep?.k ?? 0);
  const activity = { isLongWait: false, remark: isLatest ? action.remark : '' };
  if (tester.status !== 'running') return { ...activity, text: testerLine(tester, run.isAndroid) };
  if (action && isUnderWay(action, lastStep)) return { ...activity, text: capitalize(ongoingText(action)) };
  if (!lastStep) return { ...activity, text: testerLine(tester, run.isAndroid) };
  if (run.isAndroid && isReplayingBug(tester)) return { ...activity, text: testerLine(tester, true) };
  if (run.isScripted) return { ...activity, text: 'Going to the next step' };

  const waitedMs = testerClock(tester, now) - lastStep.t;
  if (waitedMs < LONG_WAIT_MS) return { ...activity, text: 'Thinking' };
  const seconds = Math.floor(waitedMs / 1000);
  return { ...activity, isLongWait: true, text: `Waiting ${seconds} s for the model to answer` };
}

/** The picture waits only for a pointer that travels. */
export function doesPictureWait(action: StartedAction | undefined, isMotionReduced: boolean): boolean {
  return !!action?.box && !isMotionReduced;
}

/**
 * Where the pointer rests between actions: at the target of the newest one that is over.
 * `arrivedAt` is the last action that the pointer reached. Its step has no pointer when the element is gone, as after
 * a link. An action that was stopped never becomes a step.
 */
export function restingPoint(
  arrivedAt: StartedAction | undefined,
  lastPointed: ProbeEvent | undefined,
  lastStep: ProbeEvent | undefined,
): { x: number; y: number } | null {
  const isNewest = !!arrivedAt && !isUnderWay(arrivedAt, lastStep) && arrivedAt.k >= (lastPointed?.k ?? 0);
  return (isNewest && centreOf(arrivedAt.box)) || (lastPointed?.pointer ?? null);
}

export function centreOf(box: Box | null): { x: number; y: number } | null {
  return box && { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

/** True until the step of the action has arrived. */
export function isUnderWay(action: StartedAction, lastStep: ProbeEvent | undefined): boolean {
  return action.k > (lastStep?.k ?? -1);
}
