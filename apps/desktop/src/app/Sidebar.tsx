import { memo } from 'react';
import type { Project, SessionSummary } from '@probe/contract';
import { chrome, mod } from '../bridge.ts';
import { Icon, SearchIcon, SlidersIcon, Ticks, useNow } from '../components/parts.tsx';
import { plural, portOf } from '../lib/format.ts';
import { isRunning, sessionAge, sessionClock } from '../lib/select.ts';
import { ticks } from '../lib/ticks.ts';
import { data, go, openSession } from '../state/actions.ts';
import { useStore } from '../state/store.ts';
import { toggleSide, ui } from '../state/ui.ts';

const dot = { width: 11, height: 11, borderRadius: '50%', background: 'var(--line2)' };
export const Lights = () => <span aria-hidden="true" style={{ display: 'flex', gap: 7, flex: 'none' }}><i style={dot} /><i style={dot} /><i style={dot} /></span>;
const action = { height: 30, display: 'flex', alignItems: 'center', gap: 8, padding: '0 6px', color: 'var(--tx2)' } as const;

const SessionRow = memo(function SessionRow({ s, on }: { s: SessionSummary; on: boolean }) {
  const now = useNow(isRunning(s)), a = sessionAge(s, now), total = Math.max(60_000, sessionClock(s, now));
  return (
    <button className={'r' + (on ? ' on' : '')} aria-current={on || undefined} onClick={() => openSession(s.id)} style={{ width: '100%', display: 'block', padding: '7px 8px 8px 24px', marginTop: 1 }}>
      <span style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}><span className="e" style={{ flex: 1, fontWeight: 500 }}>{s.name}</span><span className="m" style={{ color: a.live ? 'var(--live)' : 'var(--tx3)' }}>{a.text}</span></span>
      <span aria-hidden="true" style={{ display: 'block', position: 'relative', height: 12, margin: '4px 0 3px', borderBottom: '1px solid var(--line2)' }}><Ticks list={ticks(s.ticks ?? [], total)} /></span>
      <span className="e" style={{ display: 'block', fontSize: 12, color: 'var(--tx3)' }}>{plural(s.testers.length, 'tester')}, {plural(s.bugCount, 'bug')}</span>
    </button>
  );
});

function ProjectGroup({ p, sessions, current }: { p: Project; sessions: SessionSummary[]; current: string | null }) {
  const open = useStore(ui, (s) => s.openP[p.id]) ?? sessions.length > 0;
  return (
    <div style={{ marginTop: 8 }}>
      <button className="r" onClick={() => ui.set((s) => ({ openP: { ...s.openP, [p.id]: !open } }))} aria-expanded={open} style={{ width: '100%', height: 28, display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px', fontWeight: 600 }}>
        <Icon d="chevron" style={{ width: 12, height: 12, transform: `rotate(${open ? 90 : 0}deg)`, color: 'var(--tx3)' }} />
        <span className="e" style={{ flex: 1 }}>{p.name}</span><span className="m" style={{ color: 'var(--tx3)', fontWeight: 400 }}>{p.kind === 'project' ? portOf(p.url) : ''}</span>
      </button>
      {open && sessions.map((s) => <SessionRow key={s.id} s={s} on={s.id === current} />)}
      {open && !sessions.length && <div style={{ padding: '6px 8px 6px 24px', color: 'var(--tx3)', fontSize: 12 }}>No sessions yet.</div>}
    </div>
  );
}

export function Sidebar() {
  const { sideW, view, sid } = useStore(ui, (s) => ({ sideW: s.sideW, view: s.view, sid: s.sid }));
  const { projects, sessions, phase } = useStore(data, (s) => ({ projects: s.projects, sessions: s.sessions, phase: s.phase }));
  const current = view === 'new' || view === 'settings' ? null : sid;
  return (
    <nav aria-label="Projects and sessions" style={{ width: sideW, flex: 'none', background: 'var(--side)', borderRight: '1px solid var(--line)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div className="drag" style={{ height: 44, flex: 'none', display: 'flex', alignItems: 'center', gap: 12, padding: '0 8px 0 ' + (chrome === 'native' ? 82 : 14) + 'px' }}>
        {chrome === 'mock' && <Lights />}
        <span role="img" aria-label="Probe" style={{ display: 'inline-flex', alignItems: 'center', fontWeight: 600, fontSize: 15.5, letterSpacing: '-0.01em', flex: 1 }}>
          <span aria-hidden="true">Pr</span>
          <svg aria-hidden="true" width="13" height="19" viewBox="0 0 13 19" style={{ margin: '0 0.5px' }}><circle cx="6.5" cy="10.6" r="4.3" fill="none" stroke="currentColor" strokeWidth="1.9" /><path d="M6.5 1v9.6" stroke="var(--bug)" strokeWidth="1.9" strokeLinecap="round" /></svg>
          <span aria-hidden="true">be</span>
        </span>
        <button className="g" aria-label="Hide sidebar" title="Hide sidebar  [" onClick={toggleSide}><Icon d="sidebar" /></button>
      </div>
      <div style={{ padding: '4px 8px 8px', display: 'flex', flexDirection: 'column', gap: 2 }}>
        <button className="r" onClick={() => ui.set({ pal: { q: '', i: 0 } })} style={action}><SearchIcon /><span style={{ flex: 1 }}>Search or run</span><span className="m" style={{ color: 'var(--tx3)' }}>{mod}K</span></button>
        <button className={'r' + (view === 'new' ? ' on' : '')} onClick={() => go('new')} style={action}><Icon d="plus" /><span style={{ flex: 1 }}>New session</span><span className="m" style={{ color: 'var(--tx3)' }}>N</span></button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: '4px 8px 12px', minHeight: 0 }}>
        {projects.map((p) => <ProjectGroup key={p.id} p={p} sessions={sessions.filter((s) => s.projectId === p.id)} current={current} />)}
        {phase === 'ready' && !projects.length && <div style={{ padding: '10px 6px', color: 'var(--tx3)', fontSize: 12 }}>Your projects and their sessions appear here.</div>}
      </div>
      <div style={{ borderTop: '1px solid var(--line)', padding: '6px 8px', display: 'flex', flexDirection: 'column' }}>
        <button className={'r' + (view === 'settings' ? ' on' : '')} onClick={() => go('settings')} style={action}><SlidersIcon /><span style={{ flex: 1 }}>Settings</span><span className="m" style={{ color: 'var(--tx3)' }}>,</span></button>
      </div>
    </nav>
  );
}
