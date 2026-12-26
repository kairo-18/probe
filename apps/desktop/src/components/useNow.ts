import { useEffect, useState } from 'react';
import { engineNow } from '../state/data-store.ts';

/** Current time, refreshed each second while `isTicking`. */
export function useNow(isTicking: boolean): number {
  const [, renderAgain] = useState(0);
  useEffect(() => {
    if (!isTicking) return;
    const timer = setInterval(() => renderAgain((count) => count + 1), 1000);
    return () => clearInterval(timer);
  }, [isTicking]);
  return engineNow();
}
