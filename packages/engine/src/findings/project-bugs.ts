import type { BugStanding, Finding, ProjectBug, SessionSummary } from '@probe/contract';
import { isSameDefect } from './duplicates.ts';

const SEVERITIES: Finding['severity'][] = ['Critical', 'High', 'Medium', 'Low'];

interface Sighting {
  finding: Finding;
  session: SessionSummary;
}

/** Every defect of a project once, most severe first. `sessions` are newest first. */
export function listProjectBugs(
  sessions: SessionSummary[],
  findingsOf: (sessionId: string) => Finding[],
): ProjectBug[] {
  const groups: Sighting[][] = [];
  for (const session of sessions) {
    // Reports of one run are different defects: testers confirmed that. So only groups of newer runs can match.
    const newerGroups = [...groups];
    for (const finding of findingsOf(session.id)) {
      const matches = newerGroups.filter(
        (known) =>
          known.at(-1)!.session !== session && known.some((sighting) => isSameDefect(sighting.finding, finding)),
      );
      // One run may have reported it for two users, as different defects. Each goes with its own.
      const group = matches.find((known) => known[0]!.finding.signInAs === finding.signInAs) ?? matches[0];
      if (group) group.push({ finding, session });
      else groups.push([{ finding, session }]);
    }
  }
  const lastFinished = sessions.find((session) => session.endedAt);
  return groups.map((group) => toProjectBug(group, lastFinished)).sort(bySeverity);
}

function toProjectBug(sightings: Sighting[], lastFinished: SessionSummary | undefined): ProjectBug {
  return {
    finding: sightings[0]!.finding,
    standing: standingOf(sightings, lastFinished),
    sightings: sightings.map(({ finding, session }) => ({
      findingId: finding.id,
      sessionId: session.id,
      sessionName: session.name,
      at: finding.createdAt,
    })),
  };
}

function standingOf(sightings: Sighting[], lastFinished: SessionSummary | undefined): BugStanding {
  const [newest, ...older] = sightings;
  const lastResult = lastResultOf(newest!.finding);
  if (lastResult === 'gone') return 'Gone';
  if (lastResult === 'returned' || older.some(({ finding }) => lastResultOf(finding) === 'gone')) return 'Returned';
  const isInLastRun = !lastFinished || newest!.session.createdAt >= lastFinished.createdAt;
  if (!isInLastRun) return 'Not in last run';
  return older.length ? 'Still there' : 'New';
}

/** A bug can be replayed by itself and as a regression check: the later of the two counts. */
function lastResultOf({ verification, checkedAt = 0, regression }: Finding): 'gone' | 'returned' | 'present' {
  const check = regression?.lastRun;
  if (check && check.at > checkedAt && check.status !== 'Needs review') {
    if (check.status === 'Passed') return 'gone';
    return check.status === 'Returned' ? 'returned' : 'present';
  }
  return verification === 'No longer reproduces' ? 'gone' : 'present';
}

const bySeverity = (a: ProjectBug, b: ProjectBug) =>
  SEVERITIES.indexOf(a.finding.severity) - SEVERITIES.indexOf(b.finding.severity) ||
  b.finding.createdAt - a.finding.createdAt;
