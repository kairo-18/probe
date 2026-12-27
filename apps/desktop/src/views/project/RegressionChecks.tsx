import type { Finding } from '@probe/contract';
import { plural } from '../../lib/format.ts';
import { type CheckRun, checkRuns, runChecks, stopChecks } from '../../state/check-runs.ts';
import { openFinding } from '../../state/navigation.ts';
import { isFailingCheck } from '../../state/project-overview.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';

/** Saved bugs that are replayed without a model, to see that they stay away. */
export function RegressionChecks({ projectId, checks }: { projectId: string; checks: Finding[] }) {
  const run = useStore(checkRuns, (runs) => runs[projectId]);
  if (!checks.length)
    return (
      <p style={{ margin: '14px 0', color: 'var(--tx2)' }}>
        Open a verified finding and choose “Save regression check” under More to get started.
      </p>
    );
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 12px', alignItems: 'center', padding: '14px 0' }}>
        <span role="status" style={{ flex: '1 1 240px', color: run?.error ? 'var(--warn)' : 'var(--tx2)' }}>
          {describeRun(checks, run)}
        </span>
        {run?.currentId ? (
          <button className="b" disabled={run.isStopping} onClick={() => stopChecks(projectId)}>
            Stop after this check
          </button>
        ) : (
          <button className="b p" onClick={() => void runChecks(projectId, checks)}>
            Run all
          </button>
        )}
      </div>
      {run?.error && (
        <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere', paddingBottom: 12 }}>
          {run.error}
        </div>
      )}
      {checks.map((check) => (
        <CheckRow key={check.id} projectId={projectId} check={check} run={run} />
      ))}
      <p style={{ color: 'var(--tx3)', fontSize: 12 }}>
        Each check repeats the original actions once without AI. Use test data. Replays can change app data.
      </p>
    </>
  );
}

function CheckRow({ projectId, check, run }: { projectId: string; check: Finding; run: CheckRun | undefined }) {
  const { expectedText, lastRun } = check.regression!;
  const isRunning = !!run?.currentId;
  // In a run that stopped early, the verdicts it did not reach are older.
  const isEarlierResult = !!run?.ids.includes(check.id) && run.completed[check.id] !== lastRun?.at;
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '6px 12px',
        alignItems: 'flex-start',
        padding: '12px 0',
        borderTop: '1px solid var(--line)',
      }}
    >
      <div style={{ flex: '1 1 300px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <button
          className="r"
          style={{ fontWeight: 600 }}
          onClick={() => void openFinding(check.id, check.sessionId)}
          title="Open the bug"
        >
          {check.title}
        </button>
        <div style={{ color: 'var(--tx2)' }}>
          <span className="m">{check.path}</span> · Expect “{expectedText}”
        </div>
        {run?.currentId === check.id ? (
          <span style={{ color: 'var(--live)' }}>Replaying…</span>
        ) : lastRun ? (
          <>
            {isEarlierResult && 'Earlier result · '}
            <strong style={{ color: verdictColor(check) }}>{lastRun.status}</strong> ·{' '}
            {new Date(lastRun.at).toLocaleString()} {lastRun.note}
          </>
        ) : (
          'Not run'
        )}
      </div>
      <button
        className="b"
        aria-label={'Run ' + check.title}
        disabled={isRunning}
        onClick={() => void runChecks(projectId, [check])}
      >
        Run
      </button>
      <button
        className="b"
        aria-label={'Edit ' + check.title}
        disabled={isRunning}
        onClick={() => ui.set({ dialog: { mode: 'saveCheck', id: check.id, expectedText } })}
      >
        Edit
      </button>
    </div>
  );
}

function verdictColor(check: Finding): string {
  if (isFailingCheck(check)) return 'var(--bug)';
  return check.regression?.lastRun?.status === 'Passed' ? 'var(--success)' : 'var(--warn)';
}

function describeRun(checks: Finding[], run: CheckRun | undefined): string {
  const completedCount = Object.keys(run?.completed ?? {}).length;
  if (run?.isStopping && run.currentId) return 'Finishing current check…';
  if (run?.currentId) return `Running ${completedCount + 1} of ${run.ids.length}`;
  if (run?.error) return `Run incomplete · ${completedCount} of ${run.ids.length} completed`;
  if (run && completedCount < run.ids.length) return `Stopped after ${completedCount} of ${run.ids.length}`;

  const finished = checks.filter((check) => check.regression?.lastRun);
  if (!finished.length) return 'Not run yet';
  const passedCount = finished.filter((check) => check.regression?.lastRun?.status === 'Passed').length;
  const waitingCount = checks.length - finished.length;
  return (
    `Latest saved results · ${passedCount} of ${plural(checks.length, 'check')} passed` +
    (waitingCount ? ` · ${waitingCount} not run` : '')
  );
}
