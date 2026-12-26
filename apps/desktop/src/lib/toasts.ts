export interface Toast {
  id: number;
  text: string;
  color: string;
  bug: boolean;
  action?: { label: string; run: () => void };
}

/** First in the list is on screen. Bugs go ahead of notices; a new notice replaces an older one. */
export function pushToast(queue: readonly Toast[], added: Toast): Toast[] {
  const bugs = queue.filter((toast) => toast.bug);
  const notices = queue.filter((toast) => !toast.bug);
  return added.bug ? [...bugs, added, ...notices] : [...bugs, added];
}
export const TOAST_DURATION_MS = 9000;
/** A toast leaves sooner when another is waiting. */
export const toastDuration = (waitingCount: number): number => (waitingCount ? 3500 : TOAST_DURATION_MS);
