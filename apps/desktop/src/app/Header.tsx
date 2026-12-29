import type { Project, SessionSummary } from '@probe/contract';
import { chrome, isMac } from '../bridge.ts';
import { Icon } from '../components/icons.tsx';
import { useNow } from '../components/useNow.ts';
import type { useTabs } from '../components/useTabs.ts';
import { formatClock, isMetered, spendText } from '../lib/format.ts';
import { isActive, isRunning, sessionClock } from '../lib/select.ts';
import { followsWrittenSteps, isAndroidSession } from '../lib/android.ts';
import { sessionViewsOf } from '../lib/session-views.ts';
import { isSessionView } from '../lib/shortcuts.ts';
import { countOpenBugs } from '../state/data.ts';
import { data } from '../state/data-store.ts';
import { askToStop, togglePauseAll } from '../state/testers.ts';
import { useStore } from '../state/store.ts';
import {
  isDockOpen,
  toggleDock,
  isRightPanelOpen,
  isSidebarOpen,
  toggleRightPanel,
  toggleSidebar,
  ui,
} from '../state/ui.ts';
import { WindowButtons } from './WindowButtons.tsx';

const PAGE_NAMES = { new: 'New session', settings: 'Settings' };
const VIEW_NAMES = { live: 'Live', replay: 'Replay', findings: 'Findings', map: 'Map' };

function SessionMeter({ session }: { session: SessionSummary }) {
  const now = useNow(isRunning(session));
  return (
    <span
      className="m"
      title={isMetered(session.billing) ? 'Session time and model spend' : 'Session time and tokens used'}
      style={{ color: 'var(--tx3)', marginRight: 6 }}
    >
      {formatClock(sessionClock(session, now))}
      {!followsWrittenSteps(session) && <> &nbsp;{spendText(session)}</>}
    </span>
  );
}

export function Header({
  session,
  project,
  tabs,
}: {
  session: SessionSummary | undefined;
  /** Of the project page. */
  project: Project | undefined;
  tabs: ReturnType<typeof useTabs<string>>;
}) {
  const { view, showDock, isNarrow, isSidebarShown, isRightPanelShown } = useStore(ui, (state) => ({
    view: state.view,
    showDock: isDockOpen(state),
    isNarrow: state.isNarrow,
    isSidebarShown: isSidebarOpen(state),
    isRightPanelShown: isRightPanelOpen(state),
  }));
  const isInSession = isSessionView(view);
  // The same number as the sidebar: dismissed bugs are not counted.
  const loadedBugCount = useStore(data, ({ details }) => {
    const detail = session && details[session.id];
    return detail && countOpenBugs(detail.findings);
  });
  const bugCount = loadedBugCount ?? session?.bugCount ?? 0;
  const areTestersRunning = !!session && isRunning(session);
  return (
    <header
      className={isInSession ? 'drag session-header' : 'drag'}
      style={{
        height: 44,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '0 10px 0 ' + (!isSidebarShown && chrome === 'native' ? 82 : 14) + 'px',
        borderBottom: '1px solid var(--line)',
        overflowX: 'auto',
        overflowY: 'hidden',
      }}
    >
      {!isSidebarShown && chrome === 'mock' && isMac && !isNarrow && <WindowButtons />}
      {!isSidebarShown && (
        <button className="g" aria-label="Show sidebar" title="Show sidebar  [" onClick={toggleSidebar}>
          <Icon name="sidebar" />
        </button>
      )}
      <div className="session-title" style={{ display: 'flex', gap: 7, minWidth: 120, flex: '1 1 0' }}>
        <span className="e" style={{ color: 'var(--tx3)', flex: 'none', maxWidth: 220 }}>
          {isInSession ? (session?.projectName ?? 'Probe') : 'Probe'}
        </span>
        <span style={{ color: 'var(--line2)' }}>/</span>
        <h1
          className="e"
          title={isInSession ? session?.name : undefined}
          style={{ margin: 0, fontSize: 13, fontWeight: 600 }}
        >
          {isInSession ? (session?.name ?? '') : view === 'project' ? (project?.name ?? '') : PAGE_NAMES[view]}
        </h1>
      </div>
      {isInSession && session && (
        <>
          <div {...tabs.list} aria-label="Session views" style={{ display: 'flex', gap: 2, flex: 'none' }}>
            {sessionViewsOf(session).map((id, index) => (
              <button
                key={id}
                {...tabs.tab(id)}
                className={'g' + (view === id ? ' on' : '')}
                title={'Press ' + (index + 1)}
                style={{
                  padding: '0 10px',
                  fontWeight: 500,
                }}
              >
                {VIEW_NAMES[id]}
                {id === 'findings' && bugCount > 0 && (
                  <span className="m" style={{ color: 'var(--bug)' }}>
                    {bugCount}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div
            className="session-controls"
            style={{
              flex: '1 1 0',
              display: 'flex',
              justifyContent: 'flex-end',
              alignItems: 'center',
              gap: 6,
              minWidth: 'max-content',
            }}
          >
            <SessionMeter session={session} />
            {isActive(session) && (
              <>
                <button className="b" onClick={togglePauseAll} title="Space">
                  <Icon name={areTestersRunning ? 'pause' : 'play'} />
                  {areTestersRunning ? 'Pause all' : 'Resume all'}
                </button>
                <button className="g danger" onClick={() => askToStop()} style={{ marginLeft: 10 }}>
                  <Icon name="stop" />
                  Stop all
                </button>
              </>
            )}
            {view === 'live' && !isAndroidSession(session) && (
              <button
                className={'g' + (showDock ? ' on' : '')}
                aria-label="Toggle console and network panel"
                aria-pressed={showDock}
                title="Bottom panel  ]"
                onClick={toggleDock}
              >
                <Icon name="dock" />
              </button>
            )}
            {(view === 'live' || (isNarrow && view !== 'findings')) && (
              <button
                className={'g' + (isRightPanelShown ? ' on' : '')}
                aria-label={view === 'live' ? 'Toggle timeline panel' : 'Toggle inspector panel'}
                aria-pressed={isRightPanelShown}
                title={(view === 'live' ? 'Timeline panel' : 'Inspector') + '  \\'}
                onClick={toggleRightPanel}
              >
                <Icon name="panel" />
              </button>
            )}
          </div>
        </>
      )}
      {chrome === 'mock' && !isMac && (
        <span aria-hidden="true" style={{ display: 'flex', gap: 18, padding: '0 8px 0 12px', color: 'var(--tx2)' }}>
          <Icon name="minus" />
          <Icon name="max" />
          <Icon name="x" />
        </span>
      )}
    </header>
  );
}
