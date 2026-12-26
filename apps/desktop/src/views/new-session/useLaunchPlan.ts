import { useEffect, useState } from 'react';
import type { LaunchInput, LaunchPlan } from '@probe/contract';
import { client } from '../../api/client.ts';

const TYPING_PAUSE_MS = 120;

/** The engine's plan for this input, or null while the input is incomplete or was refused. */
export function useLaunchPlan(input: LaunchInput): LaunchPlan | null {
  const [plan, setPlan] = useState<LaunchPlan | null>(null);
  const isComplete = !!input.modelRef && input.strategies.length > 0 && input.viewports.length > 0;
  /** `input` is a new object on every render: this changes only when its content does. */
  const inputJson = JSON.stringify(input);
  useEffect(() => {
    if (!isComplete) {
      setPlan(null);
      return;
    }
    let isCurrent = true;
    const showIfCurrent = (answer: LaunchPlan | null) => {
      if (isCurrent) setPlan(answer);
    };
    const timer = setTimeout(() => {
      client()
        .call('session.plan', JSON.parse(inputJson))
        .then(showIfCurrent, () => showIfCurrent(null));
    }, TYPING_PAUSE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [inputJson, isComplete]);
  return plan;
}
