import { memo } from 'react';
import type { Project, SessionSummary } from '@probe/contract';
import { chrome, mod } from '../bridge.ts';
import { Icon, SearchIcon, SlidersIcon } from '../components/icons.tsx';
import { Ticks } from '../components/Ticks.tsx';
import { useNow } from '../components/useNow.ts';
import { plural, portOf } from '../lib/format.ts';
import { isRunning, sessionAge, sessionClock } from '../lib/select.ts';
import { buildTicks } from '../lib/ticks.ts';
import { data } from '../state/data-store.ts';
import { openSession, showView } from '../state/navigation.ts';
import { useStore } from '../state/store.ts';
import { toggleSidebar, ui } from '../state/ui.ts';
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
      <button
        className="r"
        onClick={() => ui.set((state) => ({ expandedProjects: { ...state.expandedProjects, [project.id]: !isOpen } }))}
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
      {isOpen && sessions.length > 0 && (
        <button
          className="r"
          style={{ ...actionStyle, width: '100%', paddingLeft: 24 }}
          onClick={() => ui.set({ dialog: { mode: 'checks', id: project.id } })}
        >
          Regression checks
        </button>
      )}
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

export function Sidebar() {
  const width = useStore(ui, (state) => state.sidebarWidth);
  const view = useStore(ui, (state) => state.view);
  const selectedSessionId = useStore(ui, (state) => state.sessionId);
  const { projects, sessions, phase } = useStore(data, (state) => ({
    projects: state.projects,
    sessions: state.sessions,
    phase: state.phase,
  }));
  const isInSession = view !== 'new' && view !== 'settings';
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
      <div style={{ borderTop: '1px solid var(--line)', padding: '6px 8px', display: 'flex', flexDirection: 'column' }}>
        <button
          className={'r' + (view === 'settings' ? ' on' : '')}
          onClick={() => showView('settings')}
          style={actionStyle}
        >
          <SlidersIcon />
          <span style={{ flex: 1 }}>Settings</span>
          <span className="m" style={{ color: 'var(--tx3)' }}>
            ,
          </span>
        </button>
      </div>
    </nav>
  );
}

const Logo = () => (
  <span
    role="img"
    aria-label="Probe"
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      fontWeight: 600,
      fontSize: 15.5,
      letterSpacing: '-0.01em',
      flex: 1,
    }}
  >
    <span aria-hidden="true">Pr</span>
    <svg aria-hidden="true" width="13" height="19" viewBox="0 0 13 19" style={{ margin: '0 0.5px' }}>
      <circle cx="6.5" cy="10.6" r="4.3" fill="none" stroke="currentColor" strokeWidth="1.9" />
      <path d="M6.5 1v9.6" stroke="var(--bug)" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
    <span aria-hidden="true">be</span>
  </span>
);
