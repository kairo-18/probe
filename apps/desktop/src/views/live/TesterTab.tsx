import { memo, useMemo } from 'react';
import type { Finding, ProbeEvent, Tester } from '@probe/contract';
import { Ticks } from '../../components/Ticks.tsx';
import { plural, reasonText, TESTER_STATUS, testerLine, testerRole } from '../../lib/format.ts';
import { buildTicks, toTickSources } from '../../lib/ticks.ts';

interface TesterTabProps {
  tester: Tester;
  isAndroid: boolean;
  steps: ProbeEvent[];
  findings: Map<string, Finding>;
  /** Time that the recording strip covers. */
  stripMs: number;
  isSelected: boolean;
  tabProps: object;
}

export const TesterTab = memo(function TesterTab(props: TesterTabProps) {
  const { tester, isAndroid, steps, findings, stripMs, isSelected, tabProps } = props;
  const status = TESTER_STATUS[tester.status];
  const tickSources = useMemo(() => toTickSources(steps, findings), [steps, findings]);
  return (
    <button
      {...tabProps}
      className="r"
      style={{
        flex: '1 1 150px',
        minWidth: 150,
        padding: '9px 14px 0',
        borderRight: '1px solid var(--line)',
        borderRadius: 0,
        background: isSelected ? 'var(--raise)' : 'transparent',
        boxShadow: 'inset 0 2px 0 ' + (isSelected ? 'var(--live)' : 'transparent'),
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        <i
          style={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            border: '1.5px solid ' + status.color,
            background: tester.status === 'running' ? 'var(--live)' : 'transparent',
            flex: 'none',
          }}
        />
        <b style={{ fontWeight: 600 }}>{tester.name}</b>
        <span
          className="e"
          title={tester.task ? `${testerRole(tester)} — ${tester.task}` : testerRole(tester)}
          style={{ color: 'var(--tx3)', flex: 1, display: 'flex', gap: 4 }}
        >
          {/* A long name gives way, so that the strategy stays readable. */}
          {tester.signInAs && <span className="e">{tester.signInAs}</span>}
          <span className="e" style={tester.signInAs ? { flex: 'none', maxWidth: '80%' } : undefined}>
            {tester.signInAs ? '· ' + tester.role : tester.role}
          </span>
        </span>
        <span style={{ fontSize: 12, color: status.color }}>{status.label}</span>
      </span>
      <span
        className="e"
        title={reasonText(tester.statusReason) || undefined}
        style={{
          display: 'block',
          fontSize: 12,
          color: tester.status === 'failed' ? 'var(--warn)' : 'var(--tx2)',
          marginTop: 3,
        }}
      >
        {tester.status === 'running' && steps.length
          ? plural(steps.length, 'step') +
            ' · ' +
            (tester.now.startsWith('observe')
              ? steps.at(-1)?.path || testerLine(tester, isAndroid)
              : testerLine(tester, isAndroid))
          : testerLine(tester, isAndroid)}
      </span>
      <span aria-hidden="true" style={{ display: 'block', position: 'relative', height: 16, marginTop: 5 }}>
        <Ticks ticks={buildTicks(tickSources, stripMs)} />
      </span>
    </button>
  );
});
