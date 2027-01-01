import { memo, type MouseEvent, type ReactNode } from 'react';
import type { Project, SessionSummary } from '@probe/contract';
import { chrome, mod } from '../bridge.ts';
import { Icon, MoreIcon, SearchIcon, SlidersIcon } from '../components/icons.tsx';
import { Ticks } from '../components/Ticks.tsx';
import { useNow } from '../components/useNow.ts';
import { isAndroidUrl } from '../lib/android.ts';
import { plural, portOf } from '../lib/format.ts';
import { isRunning, sessionAge, sessionClock } from '../lib/select.ts';
import { isSessionView } from '../lib/shortcuts.ts';
import { buildTicks } from '../lib/ticks.ts';
import { appUpdate, requestRestart } from '../state/app-update.ts';
import { data } from '../state/data-store.ts';
import { openProject, openSession, showView } from '../state/navigation.ts';
import { isCurrentBug, isFailingCheck } from '../state/project-overview.ts';
import { useStore } from '../state/store.ts';
import { type ProjectTab, type SidebarMenu, toggleSidebar, ui } from '../state/ui.ts';
import { Toasts } from './Toasts.tsx';
import { WindowButtons } from './WindowButtons.tsx';

const SHORTEST_STRIP_MS = 60_000;
const actionStyle = {
  height: 30,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '0 6px',
  color: 'var(--tx2)',
} as const;

const SessionRow = memo(function SessionRow({ session, isCurrent }: { session: SessionSummary; isCurrent: boolean }) {
  const now = useNow(isRunning(session));
  const age = sessionAge(session, now);
  const stripMs = Math.max(SHORTEST_STRIP_MS, sessionClock(session, now));
  return (
    <div className="menu-row" onContextMenu={(event) => openMenu(event, 'session', session.id)}>
      <button
        className={'r' + (isCurrent ? ' on' : '')}
        aria-current={isCurrent || undefined}
        onClick={() => openSession(session.id)}
        style={{ width: '100%', display: 'block', padding: '7px 8px 8px 24px', marginTop: 1 }}
      >
        <span style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
          <span className="e" style={{ flex: 1, fontWeight: 500 }}>
            {session.name}
          </span>
          <span className="m" style={{ color: age.live ? 'var(--live)' : 'var(--tx3)' }}>
            {age.text}
          </span>
        </span>
        <span
          aria-hidden="true"
          style={{
            display: 'block',
            position: 'relative',
            height: 12,
            margin: '4px 0 3px',
            borderBottom: '1px solid var(--line2)',
          }}
        >
          <Ticks ticks={buildTicks(session.ticks ?? [], stripMs)} />
        </span>
        <span className="e" style={{ display: 'block', fontSize: 12, color: 'var(--tx3)' }}>
          {plural(session.testers.length, 'tester')}, {plural(session.bugCount, 'bug')}
        </span>
      </button>
      <MenuButton kind="session" id={session.id} name={session.name} />
    </div>
  );
});

function ProjectGroup({
  project,
  sessions,
  currentSessionId,
}: {
  project: Project;
  sessions: SessionSummary[];
  currentSessionId: string | null;
}) {
  const isOpen = useStore(ui, (state) => state.expandedProjects[project.id]) ?? sessions.length > 0;
  return (
    <div style={{ marginTop: 8 }}>
      <div className="menu-row" onContextMenu={(event) => openMenu(event, 'project', project.id)}>
        <button
          className="r"
          onClick={() =>
            ui.set((state) => ({ expandedProjects: { ...state.expandedProjects, [project.id]: !isOpen } }))
          }
          aria-expanded={isOpen}
          style={{
            width: '100%',
            height: 28,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '0 6px',
            fontWeight: 600,
          }}
        >
          <Icon
            name="chevron"
            style={{ width: 12, height: 12, transform: `rotate(${isOpen ? 90 : 0}deg)`, color: 'var(--tx3)' }}
          />
          <span className="e" style={{ flex: 1 }}>
            {project.name}
          </span>
          <span className="m" style={{ color: 'var(--tx3)', fontWeight: 400 }}>
            {project.kind === 'project' ? portOf(project.url) : ''}
          </span>
        </button>
        <MenuButton kind="project" id={project.id} name={project.name} />
      </div>
      {isOpen && sessions.length > 0 && <ProjectLinks projectId={project.id} hasChecks={!isAndroidUrl(project.url)} />}
      {isOpen &&
        sessions.map((session) => (
          <SessionRow key={session.id} session={session} isCurrent={session.id === currentSessionId} />
        ))}
      {isOpen && !sessions.length && (
        <div style={{ padding: '6px 8px 6px 24px', color: 'var(--tx3)', fontSize: 12 }}>No sessions yet.</div>
      )}
    </div>
  );
}

/** Leads to what all runs of the project add up to. A failing check shows here without opening anything. */
function ProjectLinks({ projectId, hasChecks }: { projectId: string; hasChecks: boolean }) {
  const openTab = useStore(ui, (state) =>
    state.view === 'project' && state.projectId === projectId ? state.projectTab : null,
  );
  const overview = useStore(data, (state) => state.overviews[projectId]);
  const bugCount = overview?.bugs.filter(isCurrentBug).length ?? 0;
  const failingCount = overview?.checks.filter(isFailingCheck).length ?? 0;
  const link = (tab: ProjectTab, name: string, count: ReactNode) => (
    <button
      className={'r' + (openTab === tab ? ' on' : '')}
      aria-current={openTab === tab || undefined}
      style={{ ...actionStyle, width: '100%', height: 27, padding: '0 8px 0 24px' }}
      onClick={() => openProject(projectId, tab)}
    >
      <span style={{ flex: 1 }}>{name}</span>
      {count}
    </button>
  );
  return (
    <>
      {link('bugs', 'All bugs', bugCount > 0 && <span className="m">{bugCount}</span>)}
      {hasChecks &&
        link(
          'checks',
          'Regression checks',
          failingCount > 0 ? (
            <span style={{ color: 'var(--bug)', fontSize: 12 }}>{failingCount} failing</span>
          ) : (
            !!overview?.checks.length && <span className="m">{overview.checks.length}</span>
          ),
        )}
    </>
  );
}

function openMenu(event: MouseEvent, kind: SidebarMenu['kind'], id: string): void {
  event.preventDefault();
  ui.set({ menu: { kind, id, x: event.clientX, y: event.clientY } });
}

const MenuButton = ({ kind, id, name }: { kind: SidebarMenu['kind']; id: string; name: string }) => (
  <button
    className="g menu-button"
    aria-haspopup="menu"
    aria-label={'Actions for ' + name}
    title="Actions"
    onClick={(event) => {
      const { left, bottom } = event.currentTarget.getBoundingClientRect();
      ui.set({ menu: { kind, id, x: left, y: bottom + 2 } });
    }}
  >
    <MoreIcon />
  </button>
);

export function Sidebar() {
  const width = useStore(ui, (state) => state.sidebarWidth);
  const view = useStore(ui, (state) => state.view);
  const isNarrow = useStore(ui, (state) => state.isNarrow);
  const selectedSessionId = useStore(ui, (state) => state.sessionId);
  const { projects, sessions, phase } = useStore(data, (state) => ({
    projects: state.projects,
    sessions: state.sessions,
    phase: state.phase,
  }));
  const isInSession = isSessionView(view);
  return (
    <nav
      aria-label="Projects and sessions"
      style={{
        width,
        flex: 'none',
        background: 'var(--side)',
        borderRight: '1px solid var(--line)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <div
        className="drag"
        style={{
          height: 44,
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '0 8px 0 ' + (chrome === 'native' ? 82 : 14) + 'px',
        }}
      >
        {chrome === 'mock' && <WindowButtons />}
        <Logo />
        <button className="g" aria-label="Hide sidebar" title="Hide sidebar  [" onClick={toggleSidebar}>
          <Icon name="sidebar" />
        </button>
      </div>
      <div style={{ padding: '4px 8px 8px', display: 'flex', flexDirection: 'column', gap: 2 }}>
        <button className="r" onClick={() => ui.set({ palette: { query: '', index: 0 } })} style={actionStyle}>
          <SearchIcon />
          <span style={{ flex: 1 }}>Search or run</span>
          <span className="m" style={{ color: 'var(--tx3)' }}>
            {mod}K
          </span>
        </button>
        <button className={'r' + (view === 'new' ? ' on' : '')} onClick={() => showView('new')} style={actionStyle}>
          <Icon name="plus" />
          <span style={{ flex: 1 }}>New session</span>
          <span className="m" style={{ color: 'var(--tx3)' }}>
            N
          </span>
        </button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: '4px 8px 12px', minHeight: 0 }}>
        {projects.map((project) => (
          <ProjectGroup
            key={project.id}
            project={project}
            sessions={sessions.filter((session) => session.projectId === project.id)}
            currentSessionId={isInSession ? selectedSessionId : null}
          />
        ))}
        {phase === 'ready' && !projects.length && (
          <div style={{ padding: '10px 6px', color: 'var(--tx3)', fontSize: 12 }}>
            Your projects and their sessions appear here.
          </div>
        )}
      </div>
      {!isNarrow && <Toasts />}
      <div style={{ borderTop: '1px solid var(--line)', padding: '6px 8px', display: 'flex', flexDirection: 'column' }}>
        <UpdateButton />
        <button
          className={'r' + (view === 'settings' ? ' on' : '')}
          onClick={() => showView('settings')}
          style={actionStyle}
        >
          <SlidersIcon />
          <span style={{ flex: 1 }}>Settings</span>
          <span className="m" style={{ color: 'var(--tx3)' }}>
            {mod},
          </span>
        </button>
      </div>
    </nav>
  );
}

/** Appears once a new version is downloaded. */
function UpdateButton() {
  const newVersion = useStore(appUpdate, (state) => (state.status === 'ready' ? state.newVersion : null));
  if (!newVersion) return null;
  return (
    <button className="r" onClick={requestRestart} style={{ ...actionStyle, color: 'var(--tx)' }}>
      <Icon name="restart" />
      <span style={{ flex: 1 }}>Restart to update</span>
      <span className="m" style={{ color: 'var(--tx3)' }}>
        {newVersion}
      </span>
    </button>
  );
}

/** The path goes in, and stops where something breaks. Source of the app icon: build/icon.svg. */
const Logo = () => (
  <span
    role="img"
    aria-label="Probe"
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      fontWeight: 600,
      fontSize: 15.5,
      letterSpacing: '-0.01em',
      flex: 1,
    }}
  >
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 16 16">
      <path
        fill="currentColor"
        d="M2 15V5a4 4 0 0 1 4-4h3a6 6 0 0 1 0 12a2.5 2.5 0 0 1-2.5-2.5V7h2v3.5a.5.5 0 0 0 .5.5a4 4 0 0 0 0-8H6a2 2 0 0 0-2 2v10Z"
      />
      <circle cx="7.5" cy="7" r="1.75" fill="var(--bug)" />
    </svg>
    <span aria-hidden="true">Probe</span>
  </span>
);
