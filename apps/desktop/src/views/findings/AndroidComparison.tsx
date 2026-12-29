import type { Finding, Regression } from '@probe/contract';
import { ApkField } from '../../components/ApkField.tsx';
import { describeExpectation, summarizeComparison } from '../../lib/android.ts';
import {
  type AndroidComparison as Comparison,
  androidComparisons,
  chooseBuildToCompare,
  compareBuild,
  NO_COMPARISON,
  removeAndroidCheck,
  runSavedCheck,
  saveAndroidCheck,
} from '../../state/android-comparisons.ts';
import { data } from '../../state/data-store.ts';
import { isFailingCheck } from '../../state/project-overview.ts';
import { useStore } from '../../state/store.ts';

/** Replays an Android bug on another build. What was recorded about the bug stays as it is. */
export function AndroidComparison({ finding }: { finding: Finding }) {
  const isEnabled = useStore(data, (state) => state.androidEnabled);
  const hasEnded = useStore(
    data,
    ({ sessions }) => !!sessions.find((session) => session.id === finding.sessionId)?.endedAt,
  );
  const isCodeServed = useStore(
    data,
    ({ sessions }) => !!sessions.find((session) => session.id === finding.sessionId)?.android?.isCodeServed,
  );
  const comparison = useStore(androidComparisons, (comparisons) => comparisons[finding.id] ?? NO_COMPARISON);
  const { apk, activity, error, result, comparedApk } = comparison;
  const isBusy = !!activity;
  // The run still has the only emulator.
  if (!finding.android || !hasEnded) return null;
  // A saved check keeps its session from being deleted, so it can be removed without the preview.
  if (!isEnabled)
    return finding.regression ? <SavedCheck finding={finding} comparison={comparison} canReplay={false} /> : null;
  return (
    <form
      aria-label="Compare another build"
      onSubmit={(event) => {
        event.preventDefault();
        void compareBuild(finding.id);
      }}
      style={{ display: 'grid', gap: 8, paddingTop: 12, borderTop: '1px solid var(--line)' }}
    >
      <h3 className="h3" style={{ margin: 0 }}>
        Compare another build
      </h3>
      <span style={{ color: 'var(--tx2)' }}>
        Replays the same steps on another build of this app, signed with the same key. The bug above does not change.
      </span>
      {isCodeServed && (
        <span style={{ color: 'var(--warn)' }}>
          This app loads its code from a local server. The replay tests what that server has now, whichever APK you
          choose.
        </span>
      )}
      <ApkField
        apk={apk}
        isInvalid={!!error}
        isDisabled={isBusy}
        onChange={(path) => chooseBuildToCompare(finding.id, path)}
      />
      <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button className="b" type="submit" disabled={isBusy}>
          {activity === 'comparing' ? 'Replaying' : 'Replay on this build'}
        </button>
        <span role="status" style={{ color: 'var(--tx2)' }}>
          {(activity === 'comparing' || activity === 'checking') &&
            'Starting an emulator and replaying. This can take a few minutes.'}
        </span>
      </span>
      <ErrorText text={error} />
      {result && <ComparisonResult result={result} apk={comparedApk} />}
      <SavedCheck finding={finding} comparison={comparison} canReplay />
    </form>
  );
}

const ErrorText = ({ text }: { text: string }) =>
  text && (
    <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
      {text}
    </div>
  );

function ComparisonResult({ result, apk }: { result: Finding; apk: string }) {
  const { title, explanation, color } = summarizeComparison(result);
  return (
    <div role="status" className="callout" style={{ borderColor: color }}>
      <b style={{ fontWeight: 600 }}>
        {title}, {result.runsText}.
      </b>{' '}
      {explanation}
      <div className="m" style={{ color: 'var(--tx3)' }}>
        {apk}
      </div>
      <div style={{ color: 'var(--tx2)' }}>Shown until Probe closes. It is not saved with the bug.</div>
    </div>
  );
}

/** Unlike a comparison, the last result of a saved check stays with the bug. */
function SavedCheck({
  finding,
  comparison: { activity, error },
  canReplay,
}: {
  finding: Finding;
  comparison: Comparison;
  canReplay: boolean;
}) {
  const { regression, verification, wasVerified, android } = finding;
  const isBusy = !!activity;
  if (!regression && verification !== 'Verified' && !wasVerified) return null;
  return (
    <section
      aria-label="Saved check"
      style={{ display: 'grid', gap: 8, paddingTop: 10, borderTop: '1px solid var(--line)' }}
    >
      <div style={{ color: 'var(--tx2)', overflowWrap: 'anywhere' }}>
        {regression
          ? `Saved check: ${describeExpectation(android!)}.`
          : `Keep “${android!.check.expected}” as a check to run on later builds. Its last result is saved with the bug.`}
      </div>
      {regression && <LastCheckResult finding={finding} isRunning={activity === 'checking'} />}
      {!canReplay && <ErrorText text={error} />}
      <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {!regression && (
          <button className="b" type="button" disabled={isBusy} onClick={() => void saveAndroidCheck(finding)}>
            Save check
          </button>
        )}
        {regression && canReplay && (
          <button className="b" type="button" disabled={isBusy} onClick={() => void runSavedCheck(finding.id)}>
            {activity === 'checking' ? 'Running check' : 'Run saved check on this build'}
          </button>
        )}
        {regression && (
          <button className="b" type="button" disabled={isBusy} onClick={() => void removeAndroidCheck(finding)}>
            Remove check
          </button>
        )}
      </span>
    </section>
  );
}

/** Names the build by its digest: the chosen APK may be another one by now. */
function LastCheckResult({ finding, isRunning }: { finding: Finding; isRunning: boolean }) {
  const lastRun = finding.regression?.lastRun;
  if (!lastRun) return <div role="status">{isRunning ? 'Running for the first time.' : 'Not run yet.'}</div>;
  const { status, at: checkedAt, note, buildDigest, isCodeServed } = lastRun;
  return (
    <div role="status" style={{ overflowWrap: 'anywhere' }}>
      {isRunning && 'Earlier result: '}
      <strong style={{ color: checkColor(finding, status) }}>{status}</strong> · {new Date(checkedAt).toLocaleString()}
      {buildDigest && (
        <div className="m" style={{ color: 'var(--tx3)' }}>
          APK SHA-256 {buildDigest}
        </div>
      )}
      {isCodeServed && <div style={{ color: 'var(--tx2)' }}>With the code that its local server had then.</div>}
      {note && <div style={{ color: 'var(--tx2)' }}>{note}</div>}
    </div>
  );
}

function checkColor(finding: Finding, status: NonNullable<Regression['lastRun']>['status']): string {
  if (isFailingCheck(finding)) return 'var(--bug)';
  return status === 'Passed' ? 'var(--success)' : 'var(--warn)';
}
