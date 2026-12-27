/** 'answer' = the user just did something. 'news' = something happened by itself. 'bug' = a tester found one. */
export type ToastKind = 'bug' | 'answer' | 'news';

export interface Toast {
  id: number;
  text: string;
  color: string;
  kind: ToastKind;
  action?: { label: string; run: () => void };
  /** How many bugs a bug toast stands for. Absent = one. */
  bugCount?: number;
}

const ORDER: ToastKind[] = ['bug', 'answer', 'news'];

/**
 * First in the list is on screen. There is one toast of each kind: a new one replaces the older, except that bugs are
 * counted together. News waits, so that it never takes away an Undo.
 */
export function pushToast(queue: readonly Toast[], added: Toast): Toast[] {
  const previous = queue.find((toast) => toast.kind === added.kind);
  const others = queue.filter((toast) => toast !== previous);
  const latest = added.kind === 'bug' && previous ? countBugs(previous, added) : added;
  return [...others, latest].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

function countBugs(previous: Toast, added: Toast): Toast {
  const bugCount = (previous.bugCount ?? 1) + 1;
  return { ...added, bugCount, text: `${bugCount} bugs found. Latest: ${added.text}` };
}

export const TOAST_DURATION_MS = 9000;
/** A toast leaves sooner when another is waiting. */
export const toastDuration = (waitingCount: number): number => (waitingCount ? 3500 : TOAST_DURATION_MS);
