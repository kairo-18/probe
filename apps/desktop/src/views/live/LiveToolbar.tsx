import type { ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { GlobeIcon, Icon } from '../../components/icons.tsx';
import { isAndroidSession, packageOf } from '../../lib/android.ts';
import { canRun, formatClock, formatSize, splitUrl } from '../../lib/format.ts';
import { useStore } from '../../state/store.ts';
import { askToStop, toggleTester } from '../../state/testers.ts';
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
  const isAndroid = isAndroidSession(session);
  const address = isAndroid
    ? { host: packageOf(session.targetUrl), path: '' }
    : splitUrl(step?.url ?? session.targetUrl);
  return (
    <div
      style={{
        minHeight: 38,
        flex: 'none',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: '4px 10px',
        padding: '4px 10px 4px 14px',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flex: '1 1 184px', minWidth: 0 }}>
        {!isAndroid && <GlobeIcon />}
        <span className="m e" title={address.host + address.path} style={{ color: 'var(--tx2)' }}>
          <span style={{ color: 'var(--tx3)' }}>{address.host}</span>
          {address.path}
        </span>
      </div>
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
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginLeft: 'auto' }}>
        {!isAndroid && (
          <button
            className={'g' + (showAllTesters ? ' on' : '')}
            aria-pressed={showAllTesters}
            onClick={() => ui.set({ showAllTesters: !showAllTesters, pinnedStep: null })}
            title="G"
          >
            <Icon name="grid" />
            All testers
          </button>
        )}
        {canRun(tester) && <TesterControls tester={tester} />}
      </div>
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
      <button className="g" onClick={() => askToStop(tester)}>
        <Icon name="stop" />
        Stop {tester.name}
      </button>
    </>
  );
}
