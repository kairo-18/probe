import { type KeyboardEvent, useEffect, useRef } from 'react';
import { Overlay } from '../components/parts.tsx';
import { bySeverity } from '../lib/select.ts';
import { curSession, data, exportAll, go, openFinding, selectSession, switchTheme, togglePauseAll } from '../state/actions.ts';
import { useStore } from '../state/store.ts';
import { ui } from '../state/ui.ts';

const close = () => ui.set({ pal: null });
export function Palette() {
  const pal = useStore(ui, (s) => s.pal)!, sid = useStore(ui, (s) => s.sid);
  const { sessions, findings } = useStore(data, (d) => ({ sessions: d.sessions, findings: (sid && d.details[sid]?.findings) || undefined }));
  const list = useRef<HTMLDivElement>(null);
  const s = curSession();
  const all: Array<{ id: string; n: string; k: string; run: () => void }> = [
    { id: 'new', n: 'New session', k: 'N', run: () => go('new') },
    ...(s ? [
      { id: 'live', n: 'Go to Live', k: '1', run: () => go('live') }, { id: 'replay', n: 'Go to Replay', k: '2', run: () => go('replay') },
      { id: 'findings', n: 'Go to Findings', k: '3', run: () => go('findings') }, { id: 'map', n: 'Go to Map', k: '4', run: () => go('map') },
      { id: 'pause', n: 'Pause or resume all testers', k: 'Space', run: togglePauseAll }, { id: 'grid', n: 'Show all testers side by side', k: 'G', run: () => go('live', { grid: true }) },
      { id: 'export', n: 'Export all bugs', k: '', run: exportAll },
    ] : []),
    { id: 'theme', n: 'Switch between dark and light', k: '', run: switchTheme },
    { id: 'settings', n: 'Settings', k: ',', run: () => go('settings') }, { id: 'keys', n: 'Keyboard shortcuts', k: '', run: () => go('settings', { tab: 'keys' }) },
    ...bySeverity(findings ?? []).map((f) => ({ id: f.id, n: 'Bug: ' + f.title, k: '', run: () => void openFinding(f.id, f.sessionId) })),
    ...sessions.map((x) => ({ id: x.id, n: 'Session: ' + x.name, k: '', run: () => selectSession(x.id, 'live') })),
    ...(s ? [{ id: 'edit', n: 'Edit project ' + s.projectName, k: '', run: () => ui.set({ dlg: { mode: 'project', id: s.projectId } }) }, { id: 'delete', n: 'Delete this session', k: '', run: () => ui.set({ dlg: { mode: 'delete', id: s.id } }) }] : []),
  ];
  const q = pal.q.toLowerCase(), items = all.filter((c) => c.n.toLowerCase().includes(q)), i = Math.min(pal.i, Math.max(0, items.length - 1));
  const run = (c: (typeof items)[number]) => { close(); setTimeout(c.run, 0); };
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [i]);
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ui.set({ pal: { q: pal.q, i: Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))) } }); }
    else if (e.key === 'Enter' && items[i]) { e.preventDefault(); run(items[i]); }
  };
  return (
    <Overlay label="Command palette" close={close} top maxWidth={560} style={{ overflow: 'hidden' }}>
      <input data-focus role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[i] ? 'cmd-' + i : undefined} aria-autocomplete="list" aria-label="Search or run a command" value={pal.q} onChange={(e) => ui.set({ pal: { q: e.target.value, i: 0 } })} onKeyDown={key} placeholder="Search sessions and bugs, or run a command"
        style={{ width: '100%', height: 46, border: 0, borderBottom: '1px solid var(--line)', background: 'none', padding: '0 16px', fontSize: 14, outline: 'none' }} />
      <div ref={list} id="palette-list" role="listbox" aria-label="Commands" style={{ maxHeight: 380, overflow: 'auto', padding: 6 }}>
        {items.map((c, j) => <button key={c.id} id={'cmd-' + j} role="option" aria-selected={i === j} tabIndex={-1} className={'r' + (i === j ? ' on' : '')} onClick={() => run(c)} style={{ width: '100%', display: 'flex', gap: 12, padding: '7px 10px' }}><span className="e" style={{ flex: 1 }}>{c.n}</span><span className="m" style={{ color: 'var(--tx3)' }}>{c.k}</span></button>)}
        {!items.length && <div style={{ padding: 10, color: 'var(--tx2)' }}>Nothing matches. Try a page name or a bug title.</div>}
      </div>
    </Overlay>
  );
}
