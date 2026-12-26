import type { SessionSummary } from '@probe/contract';
import { chrome, isMac } from '../bridge.ts';
import { Icon, useNow, type useTabs } from '../components/parts.tsx';
import { mmss, spendText } from '../lib/format.ts';
import { isActive, isRunning, sessionClock } from '../lib/select.ts';
import type { ViewId } from '../lib/shortcuts.ts';
import { data, stopAll, togglePauseAll } from '../state/actions.ts';
import { useStore } from '../state/store.ts';
import { rightOpen, sideOpen, toggleRight, toggleSide, ui } from '../state/ui.ts';
import { Lights } from './Sidebar.tsx';

export const VIEWS = ['live', 'replay', 'findings', 'map'] as const satisfies readonly ViewId[];
const NAME = { live: 'Live', replay: 'Replay', findings: 'Findings', map: 'Map' };

function Meter({ s }: { s: SessionSummary }) {
  const now = useNow(isRunning(s));
  return <span className="m" title={s.billing === 'api' || s.billing === 'unknown' ? 'Session time and model spend' : 'Session time and tokens used'} style={{ color: 'var(--tx3)', marginRight: 6 }}>{mmss(sessionClock(s, now))} &nbsp;{spendText(s)}</span>;
}

export function Header({ session, tabs }: { session: SessionSummary | undefined; tabs: ReturnType<typeof useTabs<string>> }) {
  const { view, side, right, dock, narrow } = useStore(ui, (s) => ({ view: s.view, side: sideOpen(s), right: rightOpen(s), dock: s.dock, narrow: s.narrow }));
  const inSession = view !== 'new' && view !== 'settings';
  // The same number as the sidebar: dismissed bugs are not counted.
  const detail = useStore(data, (d) => (session ? d.details[session.id]?.findings.filter((f) => f.triage !== 'dismissed').length : undefined));
  const bugs = detail ?? session?.bugCount ?? 0, running = !!session && isRunning(session);
  return (
    <header className="drag" style={{ height: 44, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px 0 ' + (!side && chrome === 'native' ? 82 : 14) + 'px', borderBottom: '1px solid var(--line)', overflowX: 'auto', overflowY: 'hidden' }}>
      {!side && chrome === 'mock' && isMac && !narrow && <Lights />}
      {!side && <button className="g" aria-label="Show sidebar" title="Show sidebar  [" onClick={toggleSide}><Icon d="sidebar" /></button>}
      <div style={{ display: 'flex', gap: 7, minWidth: 120, flex: '1 1 0' }}>
        <span className="e" style={{ color: 'var(--tx3)', flex: 'none', maxWidth: 220 }}>{inSession ? session?.projectName ?? 'Probe' : 'Probe'}</span><span style={{ color: 'var(--line2)' }}>/</span>
        <h1 className="e" title={inSession ? session?.name : undefined} style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{view === 'new' ? 'New session' : view === 'settings' ? 'Settings' : session?.name ?? ''}</h1>
      </div>
      {inSession && session && <>
        <div {...tabs.list} aria-label="Session views" style={{ display: 'flex', gap: 2, flex: 'none' }}>
          {VIEWS.map((id, i) => (
            <button key={id} {...tabs.tab(id)} className={'g' + (view === id ? ' on' : '')} title={'Press ' + (i + 1)} style={{ padding: '0 10px', fontWeight: 500 }}>
              {NAME[id]}{id === 'findings' && bugs > 0 && <span className="m" style={{ color: 'var(--bug)' }}>{bugs}</span>}
            </button>
          ))}
        </div>
        <div style={{ flex: '1 1 0', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, minWidth: 'max-content' }}>
          <Meter s={session} />
          {isActive(session) && <>
            <button className="b" onClick={togglePauseAll} title="Space"><Icon d={running ? 'pause' : 'play'} />{running ? 'Pause all' : 'Resume all'}</button>
            <button className="b" onClick={stopAll}><Icon d="stop" />Stop all</button>
          </>}
          {view === 'live' && <button className={'g' + (dock ? ' on' : '')} aria-label="Toggle console and network panel" aria-pressed={dock} title="Bottom panel  ]" onClick={() => ui.set({ dock: !dock })}><Icon d="dock" /></button>}
          {(view === 'live' || (narrow && view !== 'findings')) && <button className={'g' + (right ? ' on' : '')} aria-label={view === 'live' ? 'Toggle timeline panel' : 'Toggle inspector panel'} aria-pressed={right} title={(view === 'live' ? 'Timeline panel' : 'Inspector') + '  \\'} onClick={toggleRight}><Icon d="panel" /></button>}
        </div>
      </>}
      {chrome === 'mock' && !isMac && <span aria-hidden="true" style={{ display: 'flex', gap: 18, padding: '0 8px 0 12px', color: 'var(--tx2)' }}><Icon d="minus" /><Icon d="max" /><Icon d="x" /></span>}
    </header>
  );
}
