import type { ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { GlobeIcon, Icon } from '../../components/icons.tsx';
import { canRun, formatClock, formatSize, splitUrl } from '../../lib/format.ts';
import { useStore } from '../../state/store.ts';
import { stopTester, toggleTester } from '../../state/testers.ts';
import { ui } from '../../state/ui.ts';

/** The address the tester is on, and what one can do with this tester. */
export function LiveToolbar({
  session,
  tester,
  step,
}: {
  session: SessionSummary;
  tester: Tester;
  step: ProbeEvent | undefined;
}) {
  const isPinned = useStore(ui, (state) => state.pinnedStep !== null);
  const showAllTesters = useStore(ui, (state) => state.showAllTesters);
  const address = splitUrl(step?.url ?? session.targetUrl);
  return (
    <div
      style={{
        height: 38,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 10px 0 14px',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <GlobeIcon />
      <span className="m e" style={{ flex: 1, color: 'var(--tx2)' }}>
        <span style={{ color: 'var(--tx3)' }}>{address.host}</span>
        {address.path}
      </span>
      {isPinned && step && (
        <button
          className="b"
          onClick={() => ui.set({ pinnedStep: null })}
          style={{ height: 24, color: 'var(--warn)', borderColor: 'var(--warn)' }}
        >
          Viewing {formatClock(step.t)}. Back to live
        </button>
      )}
      <span className="m" style={{ color: 'var(--tx3)', whiteSpace: 'nowrap' }}>
        {formatSize(tester.w, tester.h)}
      </span>
      <button
        className={'g' + (showAllTesters ? ' on' : '')}
        aria-pressed={showAllTesters}
        onClick={() => ui.set({ showAllTesters: !showAllTesters, pinnedStep: null })}
        title="G"
      >
        <Icon name="grid" />
        All testers
      </button>
      {canRun(tester) && <TesterControls tester={tester} />}
    </div>
  );
}

function TesterControls({ tester }: { tester: Tester }) {
  const isRunning = tester.status === 'running';
  return (
    <>
      {tester.status !== 'queued' && (
        <button className="g" onClick={() => toggleTester(tester)}>
          <Icon name={isRunning ? 'pause' : 'play'} />
          {isRunning ? 'Pause' : 'Resume'} {tester.name}
        </button>
      )}
      <button className="g" onClick={() => stopTester(tester)}>
        <Icon name="stop" />
        Stop {tester.name}
      </button>
    </>
  );
}
