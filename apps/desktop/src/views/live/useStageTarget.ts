import { useEffect, useState } from 'react';
import type { ProbeEvent } from '@probe/contract';
import { GLIDE_MS, isUnderWay } from '../../lib/live-activity.ts';
import { data } from '../../state/data-store.ts';
import { useStore } from '../../state/store.ts';

/**
 * `target` is the action to point at on the live picture, or null when the last step is to be shown.
 * A step is often over before the pointer arrives, so an action stays for at least as long as that takes.
 * `pressKey` changes with every action that has an element.
 */
export function useStageTarget(testerId: string, lastStep: ProbeEvent | undefined) {
  const action = useStore(data, (state) => state.startedActions[testerId]);
  const [arrivedAction, setArrivedAction] = useState(action);
  useEffect(() => {
    const timer = setTimeout(() => setArrivedAction(action), GLIDE_MS);
    return () => clearTimeout(timer);
  }, [action]);
  const isShown = !!action && (isUnderWay(action, lastStep) || arrivedAction !== action);
  return { target: isShown ? action : null, pressKey: action?.box ? action.k : undefined };
}
