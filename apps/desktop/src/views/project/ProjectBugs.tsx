import { useState } from 'react';
import type { BugStanding, ProjectBug } from '@probe/contract';
import { SegmentedControl } from '../../components/controls.tsx';
import { formatAge, plural, sentToText, SEVERITY_COLOR } from '../../lib/format.ts';
import { engineNow } from '../../state/data-store.ts';
import { openFinding } from '../../state/navigation.ts';
import { isCurrentBug } from '../../state/project-overview.ts';

type BugFilter = 'current' | 'gone' | 'dismissed';
const FILTERS: Record<BugFilter, { name: string; matches: (bug: ProjectBug) => boolean; emptyText: string }> = {
  current: {
    name: 'To do',
    matches: isCurrentBug,
    emptyText: 'Nothing left to do. Bugs of every run in this project appear here.',
  },
  gone: {
    name: 'Gone',
    matches: ({ standing, finding }) => standing === 'Gone' && finding.triage !== 'dismissed',
    emptyText: 'Bugs move here when “Check fix” or a regression check no longer shows them.',
  },
  dismissed: {
    name: 'Dismissed',
    matches: ({ finding }) => finding.triage === 'dismissed',
    emptyText: 'No bug was dismissed.',
  },
};
const ANDROID_GONE_TEXT = 'Nothing here. Replaying a bug on another build does not move it.';
const FILTER_IDS = Object.keys(FILTERS) as BugFilter[];

const STANDINGS: Record<BugStanding, { color: string; explanation: string }> = {
  New: { color: 'var(--live)', explanation: 'First reported by the last run' },
  'Still there': { color: 'var(--tx)', explanation: 'The last run reported it again' },
  'Not in last run': {
    color: 'var(--tx2)',
    explanation: 'The last run did not report it. It may not have looked there',
  },
  Gone: { color: 'var(--success)', explanation: 'A replay no longer shows it' },
  Returned: { color: 'var(--bug)', explanation: 'It was gone, and was seen again' },
};

/** Every defect of the project once, however many runs reported it. */
export function ProjectBugs({ bugs, isAndroid }: { bugs: ProjectBug[]; isAndroid: boolean }) {
  const [filter, setFilter] = useState<BugFilter>('current');
  const emptyText = isAndroid && filter === 'gone' ? ANDROID_GONE_TEXT : FILTERS[filter].emptyText;
  const shownBugs = bugs.filter(FILTERS[filter].matches);
  return (
    <>
      <div style={{ padding: '12px 0', marginLeft: -6 }}>
        <SegmentedControl
          label="Show"
          height={26}
          padding="0 8px"
          value={filter}
          onSelect={setFilter}
          options={FILTER_IDS.map((id) => ({
            id,
            label: `${FILTERS[id].name} ${bugs.filter(FILTERS[id].matches).length}`,
          }))}
        />
      </div>
      {shownBugs.map((bug) => (
        <ProjectBugRow key={bug.finding.id} bug={bug} />
      ))}
      {!shownBugs.length && (
        <div style={{ padding: '14px 0', color: 'var(--tx2)', borderTop: '1px solid var(--line)' }}>{emptyText}</div>
      )}
    </>
  );
}

function ProjectBugRow({ bug: { finding, standing, sightings } }: { bug: ProjectBug }) {
  const latest = sightings[0]!;
  const age = formatAge(latest.at, engineNow());
  const decision = sentToText(finding) || (finding.triage === 'accepted' ? 'Accepted' : '');
  return (
    <button
      className="r"
      onClick={() => void openFinding(finding.id, finding.sessionId)}
      style={{
        width: 'calc(100% + 20px)',
        margin: '0 -10px',
        padding: '10px',
        borderRadius: 0,
        borderTop: '1px solid var(--line)',
        display: 'flex',
        gap: 14,
      }}
    >
      <span style={{ width: 56, flex: 'none', color: SEVERITY_COLOR[finding.severity], fontWeight: 500 }}>
        {finding.severity}
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontWeight: 600, overflowWrap: 'anywhere' }}>{finding.title}</span>
        <span style={{ display: 'block', fontSize: 12, color: 'var(--tx3)', overflowWrap: 'anywhere' }}>
          <span className="m">{finding.path}</span>
          {finding.signInAs && ` · as ${finding.signInAs}`} · {plural(sightings.length, 'run')}, last in “
          {latest.sessionName}” {age === 'now' ? 'just now' : age + ' ago'}
        </span>
      </span>
      <span style={{ flex: 'none', textAlign: 'right', fontSize: 12 }}>
        <span
          title={STANDINGS[standing].explanation}
          style={{ display: 'block', color: STANDINGS[standing].color, fontWeight: 600 }}
        >
          {standing}
        </span>
        <span style={{ color: 'var(--tx2)' }}>{decision}</span>
      </span>
    </button>
  );
}
