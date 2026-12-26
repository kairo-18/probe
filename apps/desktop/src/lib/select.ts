import type { Finding, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { lastIndexAtOrBefore } from './binary-search.ts';
import { SEVERITY_RANK, formatAge } from './format.ts';

export type FindingFilter = 'open' | 'accepted' | 'dismissed';

/** The tester's clock now; it only advances while running. */
export const testerClock = (tester: Pick<Tester, 'status' | 'clockMs' | 'clockAt'>, now: number): number =>
  tester.clockMs + (tester.status === 'running' ? Math.max(0, now - tester.clockAt) : 0);
export const sessionClock = (session: Pick<SessionSummary, 'testers'>, now: number): number =>
  session.testers.reduce((longest, tester) => Math.max(longest, testerClock(tester, now)), 0);
export const isRunning = (session: Pick<SessionSummary, 'testers'>): boolean =>
  session.testers.some((tester) => tester.status === 'running' || tester.status === 'queued');
export const isActive = (session: Pick<SessionSummary, 'testers'>): boolean =>
  session.testers.some(
    (tester) => tester.status === 'running' || tester.status === 'paused' || tester.status === 'queued',
  );
export function sessionAge(session: SessionSummary, now: number): { text: string; live: boolean } {
  if (isRunning(session)) return { text: 'live', live: true };
  if (isActive(session)) return { text: 'paused', live: false };
  return { text: formatAge(session.endedAt ?? session.createdAt, now), live: false };
}

/** A step this close after the playhead counts as reached: seeking to a step must select it. */
const STEP_TOLERANCE_MS = 10;
/** Index of the last step at or before `time`; 0 before the first. */
export const stepIndexAt = (steps: readonly Pick<ProbeEvent, 't'>[], time: number): number =>
  Math.max(0, lastIndexAtOrBefore(steps, time + STEP_TOLERANCE_MS));

export const bySeverity = (findings: readonly Finding[]): Finding[] =>
  findings.toSorted((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.createdAt - b.createdAt);
export const filterFindings = (findings: readonly Finding[], filter: FindingFilter): Finding[] =>
  findings.filter((finding) => finding.triage === filter);
export const countFindings = (findings: readonly Finding[]): Record<FindingFilter, number> => ({
  open: filterFindings(findings, 'open').length,
  accepted: filterFindings(findings, 'accepted').length,
  dismissed: filterFindings(findings, 'dismissed').length,
});

/** After marking a bug, the selection moves to the next one, else the previous. */
export function neighbour(findings: readonly Finding[], id: string): string | null {
  const index = findings.findIndex((finding) => finding.id === id);
  return (findings[index + 1] ?? findings[index - 1])?.id ?? null;
}

/** Next bug after `time` across all testers, in time order, wrapping round. */
export function nextBug(findings: readonly Finding[], time: number): Finding | null {
  const inOrder = findings.toSorted((a, b) => a.t - b.t);
  return inOrder.find((finding) => finding.t > time + 500) ?? inOrder[0] ?? null;
}
export const indexById = <T extends { id: string }>(entries: readonly T[]): Map<string, T> =>
  new Map(entries.map((entry) => [entry.id, entry]));
