import type { LaunchInput, LaunchPlan, ModelInfo, TesterPlan } from '@probe/contract';
import { mod } from '../../bridge.ts';
import { formatSize, plural, testerRole } from '../../lib/format.ts';
import { planCommand, planSummary } from '../../lib/plan.ts';
import type { FormState } from '../../state/form.ts';

interface LaunchPanelProps {
  formState: FormState;
  input: LaunchInput;
  model: ModelInfo | null;
  plan: LaunchPlan | null;
  testers: TesterPlan[];
  loading: boolean;
  targetName: string;
}

/** What will run, what it will use, and the button that starts it. */
export function LaunchPanel({ formState, input, model, plan, testers, targetName, loading }: LaunchPanelProps) {
  const { launching, problem, maxMinutes } = formState;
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
        {targetName.trim() && targetName + ' · '}Up to {maxMinutes} min
      </span>
      <div>
        {!testers.length && (
          <div style={{ color: 'var(--warn)' }}>No testers yet. Choose a strategy and a viewport.</div>
        )}
        {testers.map((tester, index) => (
          <div
            key={`${tester.name}-${index}`}
            style={{
              padding: '9px 0',
              borderTop: '1px solid var(--line)',
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
            }}
          >
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}>
              <b className="e" style={{ fontWeight: 600, minWidth: 44, maxWidth: 108 }}>
                {tester.name}
              </b>
              <span className="e" style={{ flex: 1, color: 'var(--tx2)' }} title={testerRole(tester)}>
                {testerRole(tester)}
              </span>
              <span className="m" style={{ color: 'var(--tx2)', flex: 'none' }}>
                {formatSize(tester.w, tester.h)}
              </span>
            </div>
            {tester.task && (
              <span className="e" style={{ color: 'var(--tx3)', fontSize: 12 }} title={tester.task}>
                {tester.task}
              </span>
            )}
          </div>
        ))}
      </div>
      <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, color: 'var(--tx2)' }}>
        {planSummary({
          estimateUsd: plan?.estimateUsd ?? null,
          billing: model?.billing ?? null,
          billingLabel: model?.billingLabel ?? '',
          budgetUsd: input.budgetUsd,
          maxMinutes,
          maxTokens: input.maxTokens,
        })}
      </div>
      <details>
        <summary>Same run from a terminal</summary>
        <pre
          className="m"
          style={{
            margin: '6px 0 0',
            background: 'var(--well)',
            borderRadius: 5,
            padding: '10px 12px',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
            color: 'var(--tx2)',
          }}
        >
          {plan?.command ?? planCommand(input, targetName, input.modelRef)}
        </pre>
      </details>
      <span style={{ flex: 1 }} />
      {problem && (
        <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
          {problem.message}
        </div>
      )}
      <button className="b p" type="submit" disabled={launching || !model} style={{ height: 36, flex: 'none' }}>
        {!model
          ? loading
            ? 'Checking models…'
            : 'Choose a model first'
          : launching
            ? 'Launching'
            : 'Launch ' + plural(input.testers, 'tester')}
        {model && (
          <span className="m" style={{ opacity: 0.7 }}>
            {mod}↵
          </span>
        )}
      </button>
    </aside>
  );
}
