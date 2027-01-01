import type { ModelInfo } from '@probe/contract';
import { mod } from '../../bridge.ts';
import { type AndroidFormValues, METERED_MODEL_TEXT } from '../../lib/android.ts';
import { isMetered, plural } from '../../lib/format.ts';
import { type FormProblem, planSummary } from '../../lib/plan.ts';

const limitsFor = ({ signInId, hasInternet }: AndroidFormValues) => [
  'One tester, on a fresh emulator that only Probe uses. Your own emulators and phones are left alone.',
  signInId
    ? 'Every start begins as when you saved the user, which takes about a minute.'
    : 'The app starts signed out and without data.',
  hasInternet
    ? 'The app reaches the internet and the local ports you name. Online data can change between two starts, and a replay then gives no verdict.'
    : 'The app reaches the local ports you name, and no internet.',
  'The screen is recorded on this computer. Use test data only, no real passwords or personal details.',
];

interface AndroidLaunchPanelProps {
  values: AndroidFormValues;
  model: ModelInfo | null;
  isLoading: boolean;
  isLaunching: boolean;
  problem: FormProblem | null;
}

/** What will run, what this preview cannot do, and the button that starts it. */
export function AndroidLaunchPanel({ values, model, isLoading, isLaunching, problem }: AndroidLaunchPanelProps) {
  const { approach, steps, apk, maxMinutes } = values;
  const isJourney = approach === 'journey';
  const canLaunch = isJourney || !!model;
  const readyText = isJourney ? 'Run check' : 'Launch tester';
  const missingModelText = isLoading ? 'Checking models…' : 'Choose a model first';
  const fileName = apk.trim().split(/[\\/]/).at(-1);
  return (
    <aside
      className="plan"
      aria-label="Launch plan"
      style={{
        flex: '1 1 330px',
        minWidth: 0,
        borderLeft: '1px solid var(--line)',
        background: 'var(--side)',
        padding: '24px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <b style={{ fontWeight: 600 }}>What will run</b>
      <span style={{ overflowWrap: 'anywhere' }}>
        {fileName && fileName + ' · '}Up to {maxMinutes} min
      </span>
      <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, color: 'var(--tx2)' }}>
        {isJourney
          ? `${plural(steps.length, 'step')} and one text check. No model is used.`
          : modelText(model, maxMinutes)}
      </div>
      <section aria-label="What happens next" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        <b style={{ fontWeight: 600 }}>What happens next</b>
        <ol style={{ margin: '6px 0 0', paddingLeft: 18, color: 'var(--tx2)' }}>
          <li>Configure and launch.</li>
          <li>Watch the live tester or check.</li>
          <li>Review findings and the recording.</li>
        </ol>
      </section>
      <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        <h3 className="h3">Limits of this preview</h3>
        <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6, color: 'var(--tx2)' }}>
          {limitsFor(values).map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      </div>
      <span style={{ flex: 1 }} />
      {problem && !problem.field && (
        <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
          {problem.message}
        </div>
      )}
      {isLaunching && (
        <div role="status" style={{ color: 'var(--tx2)' }}>
          Checking the build and starting an emulator. This can take a few minutes. The session opens by itself.
        </div>
      )}
      <button
        id="launch-session"
        className="b p"
        type="submit"
        disabled={isLaunching || !canLaunch}
        style={{ height: 36, flex: 'none' }}
      >
        {!canLaunch ? missingModelText : isLaunching ? 'Launching' : readyText}
        {canLaunch && (
          <span className="m" style={{ opacity: 0.7 }}>
            {mod}↵
          </span>
        )}
      </button>
    </aside>
  );
}

function modelText(model: ModelInfo | null, maxMinutes: number): string {
  if (model && isMetered(model.billing)) return METERED_MODEL_TEXT;
  const { billing = null, billingLabel = '' } = model ?? {};
  return planSummary({ estimateUsd: null, billing, billingLabel, budgetUsd: 0, maxMinutes });
}
