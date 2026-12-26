import type { Finding, ProbeEvent, SessionSummary } from '@probe/contract';
import { testerLine } from '../../lib/format.ts';
import { ui } from '../../state/ui.ts';
import { TesterStage } from './TesterStage.tsx';

const focusTester = (testerIndex: number) => ui.set({ testerIndex, pinnedStep: null, showAllTesters: false });

/** Every tester's browser side by side. */
export function AllTestersStage({
  session,
  stepsByTester,
  findings,
}: {
  session: SessionSummary;
  stepsByTester: Record<string, ProbeEvent[]>;
  findings: Map<string, Finding>;
}) {
  return session.testers.map((tester, index) => {
    const steps = stepsByTester[tester.id];
    const lastStep = steps?.at(-1);
    return (
      <button
        key={tester.id}
        onClick={() => focusTester(index)}
        aria-label={'Focus ' + tester.name}
        style={{ flex: `${tester.w} 1 0`, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}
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
            restingPointer={steps?.findLast((step) => step.pointer)?.pointer}
            alignTop
          />
        </span>
      </button>
    );
  });
}
