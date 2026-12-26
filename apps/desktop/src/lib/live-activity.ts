import type { ProbeEvent, StartedAction, Tester } from '@probe/contract';
import { capitalize, ongoingText, testerLine } from './format.ts';
import { testerClock } from './select.ts';

/** How long the pointer takes to reach a target. The live picture waits for it; the tester does not. */
export const GLIDE_MS = 300;
/** A model usually answers within a few seconds. After this the wait is worth explaining. */
const LONG_WAIT_MS = 10_000;

export interface LiveActivity {
  text: string;
  /** Nothing happened for long: the user may wonder whether it still works. */
  isLongWait: boolean;
  /** Why the tester does what it does, in its own words. */
  remark: string;
}

/** What a tester is busy with. Between two steps that is the model deciding what to do next. */
export function describeActivity(
  tester: Tester,
  lastStep: ProbeEvent | undefined,
  action: StartedAction | undefined,
  now: number,
): LiveActivity {
  const isLatest = !!action && action.k >= (lastStep?.k ?? 0);
  const activity = { isLongWait: false, remark: isLatest ? action.remark : '' };
  if (tester.status !== 'running') return { ...activity, text: testerLine(tester) };
  if (action && isUnderWay(action, lastStep)) return { ...activity, text: capitalize(ongoingText(action)) };
  if (!lastStep) return { ...activity, text: testerLine(tester) };

  const waitedMs = testerClock(tester, now) - lastStep.t;
  if (waitedMs < LONG_WAIT_MS) return { ...activity, text: 'Thinking' };
  const seconds = Math.floor(waitedMs / 1000);
  return { ...activity, isLongWait: true, text: `Waiting ${seconds} s for the model to answer` };
}

/** True until the step of the action has arrived. */
export function isUnderWay(action: StartedAction, lastStep: ProbeEvent | undefined): boolean {
  return action.k > (lastStep?.k ?? -1);
}
