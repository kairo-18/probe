import type { ExplorationMap, Finding, SessionSummary } from '@probe/contract';
import { plural } from './format.ts';

export interface RunOutcome {
  title: string;
  color: string;
}

/** How a session that has ended went. */
export function runOutcome(session: Pick<SessionSummary, 'endReason' | 'review'>): RunOutcome {
  if (session.endReason === 'error') return { title: 'Run failed', color: 'var(--bug)' };
  if (session.endReason === 'user-stopped') return { title: 'Run stopped', color: 'var(--tx3)' };
  if (session.review?.length || session.endReason !== 'completed')
    return { title: 'Testing incomplete', color: 'var(--warn)' };
  return { title: 'Run complete', color: 'var(--success)' };
}

/** "6 bugs, 4 verified, 7 of 10 known pages reached". Without a map, as for Android, the pages are left out. */
export function runResultText(findings: readonly Finding[], map: ExplorationMap | null): string {
  const bugs = findings.filter((finding) => finding.triage !== 'dismissed');
  const verifiedCount = bugs.filter((finding) => finding.verification === 'Verified').length;
  const pages = map && countReached(map, 'page');
  return [
    plural(bugs.length, 'bug'),
    ...(bugs.length ? [verifiedCount + ' verified'] : []),
    ...(pages ? [`${pages.reached} of ${pages.known} known pages reached`] : []),
  ].join(', ');
}

export function countReached({ nodes }: ExplorationMap, kind: 'page' | 'state'): { reached: number; known: number } {
  const known = nodes.filter((node) => node.kind === kind);
  return { reached: known.filter((node) => node.status !== 'unexplored').length, known: known.length };
}
