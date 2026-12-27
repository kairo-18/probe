import { useEffect, useState } from 'react';
import type { ProbeEvent, StartedAction, Tester } from '@probe/contract';
import { doesPictureWait, GLIDE_MS, isUnderWay, PICTURE_HOLD_MS, RING_MS } from '../../lib/live-activity.ts';
import { prefersReducedMotion } from '../../lib/reduced-motion.ts';
import { data } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';

/**
 * `target` is the action to point at on the live picture, or null when the last step is to be shown.
 * A step is often over before the pointer arrives, so an action stays for at least as long as the picture waits.
 * The step of an action never comes when its tester is stopped meanwhile.
 * `arrivedAt` is the last action whose target the pointer reached.
 * `pressKey` is there while the ring of an action plays, and different for each one.
 */
export function useStageTarget(tester: Tester, lastStep: ProbeEvent | undefined) {
  const action = useStore(data, (state) => state.startedActions[tester.id]);
  // By number: the same action comes again when a secret in it was masked.
  const stepNumber = action?.k;
  const arrivedAt = useDelayed(action, GLIDE_MS, hasBox);
  const isPictureOld = useDelayed(stepNumber, PICTURE_HOLD_MS) !== stepNumber;
  const isRingPlaying = useDelayed(stepNumber, GLIDE_MS + RING_MS) !== stepNumber;
  const isWaitedFor = isPictureOld && doesPictureWait(action, prefersReducedMotion());
  const isRunning = tester.status === 'running';
  const isShown = !!action && isRunning && (isUnderWay(action, lastStep) || isWaitedFor);
  const isPressing = !!action?.box && isRunning && isRingPlaying;
  return { target: isShown ? action : null, arrivedAt, pressKey: isPressing ? action.k : undefined };
}

const isAny = () => true;
const hasBox = (action: StartedAction | undefined) => !!action?.box;

/** Follows a value after a delay. What was there from the start counts as seen: nothing is played again. */
function useDelayed<T>(value: T, delayMs: number, isWanted: (value: T) => boolean = isAny): T {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    if (!isWanted(value)) return undefined;
    const timer = setTimeout(() => setDelayed(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs, isWanted]);
  return delayed;
}
