import { useEffect, useLayoutEffect, useRef } from 'react';
import { chrome } from '../bridge.ts';
import { Quiet, Resizer, useTabs } from '../components/parts.tsx';
import { type Focus, match } from '../lib/shortcuts.ts';
import { data, go, loadDetail, perform } from '../state/actions.ts';
import { launch } from '../state/form.ts';
import { useStore } from '../state/store.ts';
import { setWidth, sideOpen, ui } from '../state/ui.ts';
import { FindingsView } from '../views/Findings.tsx';
import { LiveView } from '../views/Live.tsx';
import { MapView } from '../views/Map.tsx';
import { NewSession } from '../views/NewSession.tsx';
import { ReplayView } from '../views/Replay.tsx';
import { SettingsView } from '../views/Settings.tsx';
import { Dialogs } from './Dialogs.tsx';
import { Header, VIEWS } from './Header.tsx';
import { Palette } from './Palette.tsx';
import { Sidebar } from './Sidebar.tsx';
import { Toasts } from './Toasts.tsx';

function focusKind(el: Element | null): Focus {
  if (el instanceof HTMLInputElement) return el.type === 'range' ? 'range' : 'text';
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return 'text';
  // Space on the tab already open would do nothing, so it belongs to the view.
  return el instanceof HTMLButtonElement && !el.matches('[role=tab][aria-selected=true]') ? 'button' : 'other';
}

function useKeyboard(): void {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const s = ui.get(), a = match({ key: e.key, meta: e.metaKey, ctrl: e.ctrlKey, alt: e.altKey }, s.view, focusKind(document.activeElement), !!(s.pal || s.dlg));
      if (a === 'launch') { e.preventDefault(); void launch(); } else if (a && data.get().phase === 'ready' && perform(a)) e.preventDefault();
    };
    // A control that disappears while focused would leave the focus nowhere: put it back on the app.
    const out = () => setTimeout(() => { const el = document.activeElement; if (!el || el === document.body) document.querySelector<HTMLElement>('.pb')?.focus({ preventScroll: true }); }, 30);
    window.addEventListener('keydown', down);
    const mo = new MutationObserver(out);
    mo.observe(document.getElementById('root')!, { childList: true, subtree: true });
    return () => { window.removeEventListener('keydown', down); mo.disconnect(); };
  }, []);
}

function Main() {
  const { view, sid } = useStore(ui, (s) => ({ view: s.view, sid: s.sid }));
  const { phase, problem, connected } = useStore(data, (d) => ({ phase: d.phase, problem: d.problem, connected: d.connected }));
  const session = useStore(data, (d) => d.sessions.find((x) => x.id === sid));
  const loaded = useStore(data, (d) => !!(sid && d.details[sid])), error = useStore(data, (d) => (sid ? d.detailError[sid] : undefined));
  const tabs = useTabs<string>(VIEWS, view, (v) => go(v as (typeof VIEWS)[number]), 'view');
  const inSession = view !== 'new' && view !== 'settings';
  return (
    <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <Header session={session} tabs={tabs} />
      {phase === 'ready' && !connected && <div role="status" style={{ flex: 'none', padding: '7px 14px', borderBottom: '1px solid var(--line)', color: 'var(--warn)' }}>The engine stopped answering. Reconnecting; what is on screen may be out of date.</div>}
      {phase === 'starting' && <Quiet title="Starting Probe’s engine">This takes a few seconds.</Quiet>}
      {phase === 'absent' && <Quiet title="No engine to talk to">Open Probe as a desktop app. In a browser, add ?engine=…&amp;token=… to connect, or ?mock to see sample data.</Quiet>}
      {phase === 'failed' && <Quiet tone="warn" title="The engine did not start">{problem} Quit Probe and open it again. Your recordings are safe.</Quiet>}
      {phase === 'ready' && view === 'new' && <NewSession />}
      {phase === 'ready' && view === 'settings' && <SettingsView />}
      {phase === 'ready' && inSession && session && (
        <div {...tabs.panel} style={{ flex: 1, minHeight: 0, display: 'flex' }}>
          {error ? <Quiet tone="warn" title="This session could not be opened" action={<button className="b" onClick={() => void loadDetail(session.id)}>Try again</button>}>{error}</Quiet>
            : !loaded ? <Quiet>Loading the recording</Quiet>
            : view === 'live' ? <LiveView session={session} /> : view === 'replay' ? <ReplayView session={session} /> : view === 'findings' ? <FindingsView session={session} /> : <MapView session={session} />}
        </div>
      )}
    </main>
  );
}

export function App() {
  const root = useRef<HTMLDivElement>(null);
  const theme = useStore(data, (d) => d.settings.theme), side = useStore(ui, sideOpen), pal = useStore(ui, (s) => !!s.pal), dlg = useStore(ui, (s) => !!s.dlg);
  useKeyboard();
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => { if (el.clientWidth) setWidth(el.clientWidth); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="pb" data-theme={theme} data-native={chrome === 'native' ? 'mac' : undefined} ref={root} tabIndex={-1} style={{ height: '100vh', minHeight: 480, display: 'flex', position: 'relative', overflow: 'hidden', outline: 'none', background: 'var(--bg)', color: 'var(--tx)', font: "13px/1.45 'IBM Plex Sans', 'Segoe UI', sans-serif" }}>
      <div inert={pal || dlg} style={{ flex: 1, minWidth: 0, display: 'flex' }}>
        {side && <><Sidebar /><Resizer size="sideW" label="Resize sidebar" /></>}
        <Main />
      </div>
      <Toasts />
      {pal && <Palette />}
      {dlg && <Dialogs />}
    </div>
  );
}
