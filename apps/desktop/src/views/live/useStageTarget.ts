import { useEffect, useState } from 'react';
import type { Box, ProbeEvent, Tester } from '@probe/contract';
import { canRun } from '../../lib/format.ts';
import { GLIDE_MS, isUnderWay, PICTURE_HOLD_MS, RING_MS } from '../../lib/live-activity.ts';
import { data } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';

/**
 * `target` is the action to point at on the live picture, or null when the last step is to be shown.
 * A step is often over before the pointer arrives, so an action stays for at least as long as the picture waits.
 * The step of an action never comes when its tester is stopped meanwhile.
 * `lastBox` is where the pointer went last. The step itself has no box when its element is gone, as after a link.
 * `pressKey` is there while the ring of an action plays, and different for each one.
 */
export function useStageTarget(tester: Tester, lastStep: ProbeEvent | undefined) {
  const action = useStore(data, (state) => state.startedActions[tester.id]);
  const lastBox = useDelayed(action?.box ?? null, GLIDE_MS, isBox);
  const isPictureOld = useDelayed(action, PICTURE_HOLD_MS) !== action;
  const isRingPlaying = useDelayed(action, GLIDE_MS + RING_MS) !== action;
  const isShown = !!action && canRun(tester) && (isUnderWay(action, lastStep) || isPictureOld);
  const isPressing = !!action?.box && canRun(tester) && isRingPlaying;
  return { target: isShown ? action : null, lastBox, pressKey: isPressing ? action.k : undefined };
}

const isAny = () => true;
const isBox = (box: Box | null) => !!box;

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
