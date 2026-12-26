import type { Finding, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { SEV_RANK, age } from './format.ts';

export type Filter = 'open' | 'accepted' | 'dismissed';

/** The tester's clock now; it only advances while running. */
export const clockNow = (t: Pick<Tester, 'status' | 'clockMs' | 'clockAt'>, now: number): number => t.clockMs + (t.status === 'running' ? Math.max(0, now - t.clockAt) : 0);
export const sessionClock = (s: Pick<SessionSummary, 'testers'>, now: number): number => s.testers.reduce((a, t) => Math.max(a, clockNow(t, now)), 0);
export const isRunning = (s: Pick<SessionSummary, 'testers'>): boolean => s.testers.some((t) => t.status === 'running' || t.status === 'queued');
export const isActive = (s: Pick<SessionSummary, 'testers'>): boolean => s.testers.some((t) => t.status === 'running' || t.status === 'paused' || t.status === 'queued');
export function sessionAge(s: SessionSummary, now: number): { text: string; live: boolean } {
  if (isRunning(s)) return { text: 'live', live: true };
  if (isActive(s)) return { text: 'paused', live: false };
  return { text: age(s.endedAt ?? s.createdAt, now), live: false };
}

/** Index of the last step at or before `t`; 0 before the first. */
export function stepAt(events: readonly Pick<ProbeEvent, 't'>[], t: number): number {
  let lo = 0, hi = events.length - 1, at = 0;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (events[mid]!.t <= t + 10) { at = mid; lo = mid + 1; } else hi = mid - 1; }
  return at;
}
export const bySeverity = (list: readonly Finding[]): Finding[] => list.slice().sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.createdAt - b.createdAt);
export const filterFindings = (list: readonly Finding[], f: Filter): Finding[] => list.filter((x) => x.triage === f);
export const countFindings = (list: readonly Finding[]): Record<Filter, number> => ({ open: 0, accepted: 0, dismissed: 0, ...Object.fromEntries((['open', 'accepted', 'dismissed'] as const).map((f) => [f, list.filter((x) => x.triage === f).length])) });
/** After marking a bug, the selection moves to the next one, else the previous. */
export function neighbour(list: readonly Finding[], id: string): string | null {
  const i = list.findIndex((f) => f.id === id);
  return (list[i + 1] ?? list[i - 1])?.id ?? null;
}
/** Next bug after `t` across all testers, in time order, wrapping round. */
export function nextBug(list: readonly Finding[], t: number): Finding | null {
  const all = list.slice().sort((a, b) => a.t - b.t);
  return all.find((f) => f.t > t + 500) ?? all[0] ?? null;
}
export const sentLabel = (f: Finding): string => { const last = f.sentHistory.at(-1); return last ? 'Sent to ' + last.agent : ''; };
/** A finding made at the current step wins over the step itself for the stage tag. */
export const indexById = <T extends { id: string }>(list: readonly T[]): Map<string, T> => new Map(list.map((x) => [x.id, x]));
