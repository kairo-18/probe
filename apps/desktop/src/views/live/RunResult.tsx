import type { ExplorationMap, Finding, SessionSummary } from '@probe/contract';
import { isAndroidSession } from '../../lib/android.ts';
import { runOutcome, runResultText } from '../../lib/run-outcome.ts';
import { showView } from '../../state/navigation.ts';

/** Not in the design: says that the run is over, what came out of it, and where to go next. */
export function RunResult({
  session,
  findings,
  map,
}: {
  session: SessionSummary;
  findings: Finding[];
  map: ExplorationMap;
}) {
  const { title, color } = runOutcome(session);
  return (
    <section
      aria-label="Run result"
      aria-live="polite"
      style={{
        flex: 'none',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '6px 12px',
        padding: '9px 14px 9px 11px',
        background: 'var(--raise)',
        borderLeft: '3px solid ' + color,
        borderBottom: '1px solid var(--line)',
      }}
    >
      <span style={{ flex: '1 1 260px' }}>
        <b style={{ fontWeight: 600 }}>{title}</b>{' '}
        <span style={{ color: 'var(--tx2)' }}>{runResultText(findings, isAndroidSession(session) ? null : map)}</span>
      </span>
      <button className="b" onClick={() => showView('replay')}>
        Watch recording
      </button>
      <button className="b p" onClick={() => showView('findings')}>
        Review findings
      </button>
    </section>
  );
}
