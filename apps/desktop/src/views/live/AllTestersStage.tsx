import type { Finding, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { testerLine } from '../../lib/format.ts';
import { ui } from '../../state/ui.ts';
import { TesterStage } from './TesterStage.tsx';

const MAX_IN_ONE_ROW = 3;
/** A phone is so narrow that its fair share of the row would be unreadable. */
const NARROWEST_SHARE = 700;

const focusTester = (testerIndex: number) => ui.set({ testerIndex, pinnedStep: null, showAllTesters: false });

/** Every tester's browser side by side. */
export function AllTestersStage({
  session,
  selectedIndex,
  stepsByTester,
  findings,
}: {
  session: SessionSummary;
  /** The tester that the timeline and the controls belong to. */
  selectedIndex: number;
  stepsByTester: Record<string, ProbeEvent[]>;
  findings: Map<string, Finding>;
}) {
  const renderTester = (tester: Tester, index: number) => {
    const steps = stepsByTester[tester.id];
    const lastStep = steps?.at(-1);
    return (
      <button
        key={tester.id}
        onClick={() => focusTester(index)}
        aria-label={'Focus ' + tester.name}
        aria-current={index === selectedIndex || undefined}
        className="stage-tile"
        style={{ flex: `${Math.max(tester.w, NARROWEST_SHARE)} 1 0` }}
      >
        <span className="e" style={{ width: '100%' }}>
          <b style={{ fontWeight: 600 }}>{tester.name}</b>{' '}
          <span style={{ color: 'var(--tx2)' }}>{testerLine(tester)}</span>
        </span>
        <span style={{ flex: 1, minHeight: 0, display: 'block', width: '100%' }}>
          <TesterStage
            session={session}
            tester={tester}
            step={lastStep}
            finding={findings.get(lastStep?.findingId ?? '')}
            lastPointed={steps?.findLast((step) => step.pointer)}
            alignTop
          />
        </span>
      </button>
    );
  };
  const rowLength = Math.ceil(session.testers.length / (session.testers.length > MAX_IN_ONE_ROW ? 2 : 1));
  const rows = [session.testers.slice(0, rowLength), session.testers.slice(rowLength)].filter((row) => row.length);
  return (
    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
      {rows.map((row, rowIndex) => (
        <div key={rowIndex} style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12 }}>
          {row.map((tester, column) => renderTester(tester, rowIndex * rowLength + column))}
        </div>
      ))}
    </div>
  );
}
