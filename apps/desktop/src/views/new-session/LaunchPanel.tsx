import { useEffect, useRef, useState } from 'react';
import type { LaunchInput, LaunchPlan, ModelInfo, TesterPlan } from '@probe/contract';
import { copyText, mod } from '../../bridge.ts';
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
  commandTarget?: string;
  isDesktop?: boolean;
}

/** What will run, what it will use, and the button that starts it. */
export function LaunchPanel({
  formState,
  input,
  model,
  plan,
  testers,
  targetName,
  commandTarget,
  isDesktop = false,
  loading,
}: LaunchPanelProps) {
  const { launching, problem, maxMinutes } = formState;
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const command = plan?.command ?? planCommand(input, commandTarget ?? targetName, input.modelRef, isDesktop);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const copyCommand = () => {
    void copyText(command)
      .then((didCopy) => {
        if (!didCopy) return;
        setCopied(true);
        clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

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
      <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <b style={{ fontWeight: 600 }}>What will run</b>
        <span style={{ overflowWrap: 'anywhere' }}>
          {targetName.trim() && targetName + ' · '}Up to {maxMinutes} min
        </span>
      </div>
      <section aria-label="What happens next" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
        <b style={{ fontWeight: 600 }}>What happens next</b>
        <ol style={{ margin: '6px 0 0', paddingLeft: 18, color: 'var(--tx2)' }}>
          <li>Configure testers and launch.</li>
          <li>Watch their live testing.</li>
          <li>Review findings, coverage map and recordings.</li>
        </ol>
      </section>
      <div
        style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}
      >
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
        <details style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <summary>Same run from a terminal</summary>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
            <button type="button" className="g" onClick={copyCommand} style={{ height: 24, fontSize: 12 }}>
              {copied ? 'Copied' : 'Copy command'}
            </button>
          </div>
          <pre
            className="m"
            style={{
              margin: '4px 0 0',
              background: 'var(--well)',
              borderRadius: 5,
              padding: '10px 12px',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              color: 'var(--tx2)',
              maxHeight: 200,
              overflowY: 'auto',
            }}
          >
            {command}
          </pre>
        </details>
      </div>
      <div
        style={{
          flex: 'none',
          borderTop: '1px solid var(--line)',
          paddingTop: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div style={{ color: 'var(--tx2)' }}>
          {planSummary({
            estimateUsd: plan?.estimateUsd ?? null,
            billing: model?.billing ?? null,
            billingLabel: model?.billingLabel ?? '',
            budgetUsd: input.budgetUsd,
            maxMinutes,
            maxTokens: input.maxTokens,
          })}
        </div>
        {problem && !problem.field && (
          <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>
            {problem.message}
          </div>
        )}
        <button
          id="launch-session"
          className="b p"
          type="submit"
          disabled={launching || !model}
          style={{ height: 36, flex: 'none' }}
        >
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
      </div>
    </aside>
  );
}
