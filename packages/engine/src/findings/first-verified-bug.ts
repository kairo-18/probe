import type { Finding, SessionSummary } from '@probe/contract';

/** From the request to launch until the replays confirmed a bug for the first time, or null when none was confirmed. */
export function msToFirstVerifiedBug({
  createdAt,
  findings,
}: Pick<SessionSummary, 'createdAt'> & { findings: Finding[] }) {
  const times = findings.flatMap(({ verifiedAt }) => (verifiedAt ? [verifiedAt] : []));
  return times.length ? Math.min(...times) - createdAt : null;
}
