import type { BugStanding, ProjectBug } from '@probe/contract';
import { bySeverity } from '../lib/select.ts';
import type { MockSession } from './mock-world.ts';

/** As the engine does it, but simpler: the sample bugs have the same label in every session. */
export function listProjectBugs(sessions: MockSession[]): ProjectBug[] {
  const lastFinished = sessions.find((session) => session.endedAt);
  const newest = new Map<string, ProjectBug>();
  for (const session of sessions)
    for (const finding of session.findings) {
      const sighting = {
        findingId: finding.id,
        sessionId: session.id,
        sessionName: session.name,
        at: session.endedAt ?? finding.createdAt,
      };
      const known = newest.get(finding.label);
      if (known) {
        known.sightings.push(sighting);
        if (known.standing === 'New') known.standing = 'Still there';
        continue;
      }
      const isInLastRun = !lastFinished || session.createdAt >= lastFinished.createdAt;
      let standing: BugStanding = isInLastRun ? 'New' : 'Not in last run';
      if (finding.verification === 'No longer reproduces') standing = 'Gone';
      newest.set(finding.label, { finding: { ...finding }, standing, sightings: [sighting] });
    }
  const bugs = [...newest.values()];
  return bySeverity(bugs.map((bug) => bug.finding)).map((finding) => bugs.find((bug) => bug.finding === finding)!);
}
