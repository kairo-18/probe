import type { SessionSummary } from '@probe/contract';
import { EmptyState } from '../components/EmptyState.tsx';
import { useTabs } from '../components/useTabs.ts';
import { sessionViewsOf } from '../lib/session-views.ts';
import { isSessionView, type SessionViewId } from '../lib/shortcuts.ts';
import { data } from '../state/data-store.ts';
import { showView } from '../state/navigation.ts';
import { loadSessionDetail } from '../state/session-details.ts';
import { useStore } from '../state/store.ts';
import { ui } from '../state/ui.ts';
import { FindingsView } from '../views/findings/FindingsView.tsx';
import { LiveView } from '../views/live/LiveView.tsx';
import { MapView } from '../views/map/MapView.tsx';
import { NewSessionView } from '../views/new-session/NewSessionView.tsx';
import { ProjectView } from '../views/project/ProjectView.tsx';
import { ReplayView } from '../views/replay/ReplayView.tsx';
import { SettingsView } from '../views/settings/SettingsView.tsx';
import { Header } from './Header.tsx';

const VIEW_COMPONENTS = { live: LiveView, replay: ReplayView, findings: FindingsView, map: MapView };

/** The header and the current view, or why there is none. */
export function MainPanel() {
  const view = useStore(ui, (state) => state.view);
  const sessionId = useStore(ui, (state) => state.sessionId);
  const session = useStore(data, (state) => state.sessions.find((candidate) => candidate.id === sessionId));
  const projectId = useStore(ui, (state) => state.projectId);
  const project = useStore(data, (state) => state.projects.find((candidate) => candidate.id === projectId));
  const isReady = useStore(data, (state) => state.phase === 'ready');
  const tabs = useTabs<string>(sessionViewsOf(session), view, (id) => showView(id as SessionViewId), 'view');
  return (
    <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <Header session={session} project={project} tabs={tabs} />
      <EngineStatus />
      {isReady && view === 'new' && <NewSessionView />}
      {isReady && view === 'settings' && <SettingsView />}
      {isReady &&
        view === 'project' &&
        (project ? <ProjectView key={project.id} project={project} /> : <ProjectGone />)}
      {isReady && isSessionView(view) && session && (
        <div {...tabs.panel} style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          <SessionContent session={session} view={view} />
        </div>
      )}
    </main>
  );
}

const ProjectGone = () => <EmptyState title="This project was removed">Choose another one on the left.</EmptyState>;

/** Nothing while the engine answers. */
function EngineStatus() {
  const { phase, problem, connected } = useStore(data, (state) => ({
    phase: state.phase,
    problem: state.problem,
    connected: state.connected,
  }));
  switch (phase) {
    case 'starting':
      return <EmptyState title="Starting Probe’s engine">This takes a few seconds.</EmptyState>;
    case 'absent':
      return (
        <EmptyState title="No engine to talk to">
          Open Probe as a desktop app. In a browser, add ?engine=…&amp;token=… to connect, or ?mock to see sample data.
        </EmptyState>
      );
    case 'failed':
      return (
        <EmptyState isWarning title="The engine did not start">
          {problem} Quit Probe and open it again. Your recordings are safe.
        </EmptyState>
      );
    case 'ready':
      return connected ? null : (
        <div
          role="status"
          style={{ flex: 'none', padding: '7px 14px', borderBottom: '1px solid var(--line)', color: 'var(--warn)' }}
        >
          The engine stopped answering. Reconnecting; what is on screen may be out of date.
        </div>
      );
  }
}

/** The view, once the session's recording is loaded. */
function SessionContent({ session, view }: { session: SessionSummary; view: SessionViewId }) {
  const isLoaded = useStore(data, (state) => !!state.details[session.id]);
  const error = useStore(data, (state) => state.detailError[session.id]);
  if (error)
    return (
      <EmptyState
        isWarning
        title="This session could not be opened"
        action={
          <button className="b" onClick={() => void loadSessionDetail(session.id)}>
            Try again
          </button>
        }
      >
        {error}
      </EmptyState>
    );
  if (!isLoaded) return <EmptyState>Loading the recording</EmptyState>;
  const View = VIEW_COMPONENTS[view];
  return <View key={session.id} session={session} />;
}
