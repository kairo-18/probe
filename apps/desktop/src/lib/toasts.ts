export interface Toast { id: number; text: string; color: string; bug: boolean; action?: { label: string; run: () => void } }

/** First in the list is on screen. Bugs go ahead of notices; a new notice replaces an older one. */
export function pushToast(queue: readonly Toast[], t: Toast): Toast[] {
  const bugs = queue.filter((x) => x.bug);
  return t.bug ? [...bugs, t, ...queue.filter((x) => !x.bug)] : [...bugs, t];
}
export const SHOW_MS = 9000;
/** A toast leaves sooner when another is waiting. */
export const showFor = (waiting: number): number => (waiting ? 3500 : SHOW_MS);
