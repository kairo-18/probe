import { type FormEvent, memo, useCallback, useMemo } from 'react';
import type { ConsoleEntry, Finding, NetworkEntry, ProbeEvent, SessionSummary, SteerNote, Tester } from '@probe/contract';
import { GlobeIcon, Icon, Resizer, Ticks, useNow, useTabs } from '../components/parts.tsx';
import { LiveFrames, Shot, Stage } from '../components/Stage.tsx';
import { StepRow, levelColor, statusColor, statusText } from '../components/StepRow.tsx';
import { range, useVirtual } from '../components/virtual.tsx';
import { SEV_COLOR, STATUS, canRun, hasEnded, mmss, reasonText, size, splitUrl, stageTag, testerLine } from '../lib/format.ts';
import { clockNow, indexById, isRunning, sessionClock } from '../lib/select.ts';
import { type TickIn, ticks } from '../lib/ticks.ts';
import { data, openFinding, steer, stopTester, toggleTester } from '../state/actions.ts';
import { useStore } from '../state/store.ts';
import { rightOpen, ui } from '../state/ui.ts';

const NO: never[] = [];
const useDetail = (id: string) => useStore(data, (d) => d.details[id])!;
export const tickItems = (events: readonly ProbeEvent[], findings: ReadonlyMap<string, Finding>): TickIn[] => events.map((e) => { const f = e.findingId ? findings.get(e.findingId) : undefined; return f ? { t: e.t, kind: e.kind, severity: f.severity } : { t: e.t, kind: e.kind }; });

const TesterTab = memo(function TesterTab({ t, total, events, findings, sel, tab }: { t: Tester; total: number; events: ProbeEvent[]; findings: Map<string, Finding>; sel: boolean; tab: object }) {
  const st = STATUS[t.status], items = useMemo(() => tickItems(events, findings), [events, findings]);
  return (
    <button {...tab} className="r" style={{ flex: '1 1 150px', minWidth: 150, padding: '9px 14px 0', borderRight: '1px solid var(--line)', borderRadius: 0, background: sel ? 'var(--raise)' : 'transparent', boxShadow: 'inset 0 2px 0 ' + (sel ? 'var(--tx)' : 'transparent') }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 7 }}><i style={{ width: 7, height: 7, borderRadius: '50%', border: '1.5px solid ' + st.color, background: t.status === 'running' ? 'var(--live)' : 'transparent', flex: 'none' }} /><b style={{ fontWeight: 600 }}>{t.name}</b><span className="e" style={{ color: 'var(--tx3)', flex: 1 }}>{t.role}</span><span style={{ fontSize: 12, color: st.color }}>{st.label}</span></span>
      <span className="e" title={reasonText(t.statusReason) || undefined} style={{ display: 'block', fontSize: 12, color: t.status === 'failed' ? 'var(--warn)' : 'var(--tx2)', marginTop: 3 }}>{testerLine(t)}</span>
      <span aria-hidden="true" style={{ display: 'block', position: 'relative', height: 16, marginTop: 5 }}><Ticks list={ticks(items, total)} /></span>
    </button>
  );
});

/** The page a tester sees now, or the one it saw at a pinned step. */
function TesterStage({ s, t, e, finding, pinned, tagged, top }: { s: SessionSummary; t: Tester; e: ProbeEvent | undefined; finding: Finding | undefined; pinned: boolean; tagged: boolean; top?: boolean }) {
  const tag = !e ? '' : finding ? finding.note : stageTag(t.name, e);
  const live = canRun(t);
  const empty = t.status === 'queued' ? t.name + ' starts when another tester finishes' : live ? 'Opening ' + s.targetUrl : t.name + ' stopped before the first step. ' + reasonText(t.statusReason);
  return (
    <Stage w={t.w} h={t.h} top={top} box={e?.box ?? finding?.box ?? null} pointer={e?.pointer ?? null} bug={!!finding} tag={tagged ? tag : ''} alt={(e ? t.name + '’s browser at ' + e.path + '. ' + tag : empty)}>
      <Shot sessionId={s.id} file={e?.screenshot ?? null} empty={e ? undefined : empty} />
      {live && <LiveFrames testerId={t.id} hidden={pinned} />}
    </Stage>
  );
}

type Row = { key: string; type: 'step'; e: ProbeEvent } | { key: string; type: 'bug'; f: Finding } | { key: string; type: 'note'; n: SteerNote };
function timelineRows(events: readonly ProbeEvent[], findings: Map<string, Finding>, steers: readonly SteerNote[], filter: 'all' | 'act' | 'obs'): Row[] {
  const notes = new Map<number, SteerNote[]>(), rows: Row[] = [];
  const last = events.length - 1;
  for (const n of steers) { const k = Math.max(0, Math.min(last, n.k)); notes.set(k, [...(notes.get(k) ?? []), n]); }
  const noteRows = (k: number) => { for (const n of notes.get(k) ?? NO) rows.push({ key: n.id, type: 'note', n }); };
  events.forEach((e, i) => {
    if (filter === 'all' || e.kind === filter) {
      rows.push({ key: e.id, type: 'step', e });
      const f = e.findingId ? findings.get(e.findingId) : undefined;
      if (f) rows.push({ key: f.id, type: 'bug', f });
    }
    noteRows(i);
  });
  if (!events.length) noteRows(0);
  return rows;
}
const BugRow = memo(function BugRow({ f }: { f: Finding }) {
  const c = SEV_COLOR[f.severity];
  return (
    <button className="r" onClick={() => void openFinding(f.id, f.sessionId)} style={{ width: '100%', display: 'flex', gap: 10, padding: '7px 12px 7px 14px', borderRadius: 0, borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
      <span aria-hidden="true" style={{ width: 32, flex: 'none', display: 'flex', justifyContent: 'center' }}><i style={{ width: 2, height: 34, background: c }} /></span>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><span style={{ display: 'block', fontSize: 12, color: c }}>{f.severity} bug, {f.verification.toLowerCase()}</span><span style={{ display: 'block', fontWeight: 600 }}>{f.title}</span></span>
    </button>
  );
});
const NoteRow = ({ n }: { n: SteerNote }) => (
  <div style={{ display: 'flex', gap: 10, padding: '6px 12px 6px 14px' }}><span style={{ width: 32, flex: 'none', fontSize: 12, color: 'var(--live)' }}>You</span><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{n.text}{n.status === 'queued' && <span style={{ color: 'var(--tx3)', fontSize: 12 }}> &nbsp;waiting for this step to end</span>}</span></div>
);
function Working({ t }: { t: Tester }) {
  const now = useNow(true);
  return <div style={{ display: 'flex', gap: 10, padding: '6px 12px 6px 14px', color: 'var(--live)' }}><span className="m" style={{ width: 32, flex: 'none' }}>{mmss(clockNow(t, now))}</span><span>{t.name} is deciding what to do next</span></div>;
}

const pickStep = (e: ProbeEvent) => ui.set((s) => ({ pin: s.pin === e.k ? null : e.k, grid: false }));
function Timeline({ t, events, findings, steers }: { t: Tester; events: ProbeEvent[]; findings: Map<string, Finding>; steers: SteerNote[] }) {
  const { tl, pin } = useStore(ui, (s) => ({ tl: s.tl, pin: s.pin }));
  const rows = useMemo(() => timelineRows(events, findings, steers, tl), [events, findings, steers, tl]);
  const keys = useMemo(() => rows.map((r) => r.key), [rows]);
  const v = useVirtual({ keys, estimate: 29, follow: pin === null, resetKey: t.id + tl + steers.length + (pin === null) });
  return (
    <div ref={v.box} className="vl" style={{ flex: 1, padding: '6px 0', minHeight: 0 }}>
      <div style={{ height: v.before }} />
      {range(v.first, v.last).map((i) => { const r = rows[i]!; return <div key={r.key} data-vi={i}>{r.type === 'step' ? <StepRow e={r.e} on={pin === r.e.k} onPick={pickStep} /> : r.type === 'bug' ? <BugRow f={r.f} /> : <NoteRow n={r.n} />}</div>; })}
      <div style={{ height: v.after }} />
      {pin === null && t.status === 'running' && <Working t={t} />}
      {t.status === 'failed' && <div style={{ padding: '6px 12px 6px 56px', color: 'var(--warn)', overflowWrap: 'anywhere' }}>{reasonText(t.statusReason) || t.name + ' stopped unexpectedly.'}</div>}
      {!rows.length && tl !== 'all' && <div style={{ padding: '6px 14px', color: 'var(--tx2)' }}>{tl === 'obs' ? 'No notes yet.' : 'No actions yet.'}</div>}
    </div>
  );
}
function SteerForm({ t }: { t: Tester }) {
  const text = useStore(ui, (s) => s.steer), off = hasEnded(t);
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); void steer(); }} style={{ borderTop: '1px solid var(--line)', padding: 10, display: 'flex', gap: 6, flex: 'none' }}>
      <label style={{ flex: 1, minWidth: 0 }}><span className="sr">Message {t.name}</span><input className="in" value={text} onChange={(e) => ui.set({ steer: e.target.value })} placeholder={`Tell ${t.name} what to try next`} disabled={off} /></label>
      <button className="b" type="submit" style={{ height: 32 }} disabled={off}>Send</button>
    </form>
  );
}
const TL = [['all', 'All'], ['act', 'Actions'], ['obs', 'Notes']] as const;
function TimelinePanel(p: { t: Tester; events: ProbeEvent[]; findings: Map<string, Finding>; steers: SteerNote[] }) {
  const { rightW, tl, over } = useStore(ui, (s) => ({ rightW: s.rightW, tl: s.tl, over: s.width < 700 }));
  return (
    <>
      {!over && <Resizer size="rightW" label="Resize timeline" />}
      <aside aria-label="Action timeline" style={{ width: rightW, flex: 'none', borderLeft: '1px solid var(--line)', display: 'flex', flexDirection: 'column', minHeight: 0, ...(over ? OVER : {}) }}>
        <div style={{ height: 38, flex: 'none', display: 'flex', alignItems: 'center', gap: 2, padding: '0 8px 0 14px', borderBottom: '1px solid var(--line)' }}>
          <b style={{ fontWeight: 600, flex: 1 }}>Timeline</b>
          {TL.map(([id, n]) => <button key={id} className={'g' + (tl === id ? ' on' : '')} aria-pressed={tl === id} onClick={() => ui.set({ tl: id })} style={{ height: 24, fontSize: 12, padding: '0 7px' }}>{n}</button>)}
        </div>
        <Timeline {...p} />
        <SteerForm t={p.t} />
      </aside>
    </>
  );
}
/** In a very narrow window side panels lie over the content instead of squeezing it. */
export const OVER = { position: 'absolute', right: 0, top: 0, bottom: 0, zIndex: 4, background: 'var(--bg)', maxWidth: '100%' } as const;

const ConsoleRow = memo(function ConsoleRow({ c }: { c: ConsoleEntry }) {
  return <div className="m" style={{ display: 'flex', gap: 14, padding: '4px 14px', borderBottom: '1px solid var(--line)', color: levelColor(c.level) }}><span style={{ color: 'var(--tx3)', width: 36, flex: 'none' }}>{mmss(c.t)}</span><span style={{ width: 38, flex: 'none' }}>{c.level}</span><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{c.message}</span><span className="e" title={c.source} style={{ color: 'var(--tx3)', maxWidth: '35%' }}>{c.source}</span></div>;
});
const NetRow = memo(function NetRow({ n, i }: { n: NetworkEntry; i: number }) {
  return <tr data-vi={i}><td style={{ color: 'var(--tx3)' }}>{mmss(n.t)}</td><td>{n.method}</td><td className="e" title={n.url} style={{ maxWidth: 0 }}>{n.path}</td><td style={{ color: statusColor(n) }}>{statusText(n)}</td><td style={{ color: 'var(--tx3)' }}>{n.type}</td><td>{n.durationMs} ms</td></tr>;
});
const empty = (text: string) => <div style={{ padding: '6px 14px', color: 'var(--tx3)', fontSize: 12 }}>{text}</div>;
function ConsoleList({ rows, follow, resetKey }: { rows: ConsoleEntry[]; follow: boolean; resetKey: string }) {
  const keys = useMemo(() => rows.map((r) => r.id), [rows]), v = useVirtual({ keys, estimate: 26, follow, resetKey });
  return <div ref={v.box} className="vl" style={{ flex: 1, minHeight: 0 }}><div style={{ height: v.before }} />{range(v.first, v.last).map((i) => <div key={rows[i]!.id} data-vi={i}><ConsoleRow c={rows[i]!} /></div>)}<div style={{ height: v.after }} />{!rows.length && empty('Nothing in the console yet.')}</div>;
}
const COLS = [['Time', 8], ['Method', 10], ['Path', 50], ['Status', 10], ['Type', 12], ['Duration', 10]] as const;
function NetworkTable({ rows, follow, resetKey }: { rows: NetworkEntry[]; follow: boolean; resetKey: string }) {
  const keys = useMemo(() => rows.map((r) => r.id), [rows]), v = useVirtual({ keys, estimate: 26, follow, resetKey });
  const gap = (h: number) => h > 0 && <tr aria-hidden="true"><td colSpan={6} style={{ height: h, padding: 0, border: 0 }} /></tr>;
  return (
    <div ref={v.box} className="vl" style={{ flex: 1, minHeight: 0 }}>
      <table className="m"><thead><tr>{COLS.map(([n, w]) => <th key={n} scope="col" style={{ width: w + '%' }}>{n}</th>)}</tr></thead>
        <tbody>{gap(v.before)}{range(v.first, v.last).map((i) => <NetRow key={rows[i]!.id} n={rows[i]!} i={i} />)}{gap(v.after)}</tbody></table>
      {!rows.length && empty('No requests yet.')}
    </div>
  );
}
function Dock({ t, con, net, k }: { t: Tester; con: ConsoleEntry[]; net: NetworkEntry[]; k: number | null }) {
  const { dockH, dockTab } = useStore(ui, (s) => ({ dockH: s.dockH, dockTab: s.dockTab }));
  const c = useMemo(() => (k === null ? con : con.filter((x) => x.k <= k)), [con, k]), n = useMemo(() => (k === null ? net : net.filter((x) => x.k <= k)), [net, k]);
  const errs = useMemo(() => c.some((x) => x.level === 'error'), [c]);
  const tabs = useTabs(['con', 'net'] as const, dockTab, (id) => ui.set({ dockTab: id }), 'dock');
  const list = { follow: k === null, resetKey: t.id + (k === null) };
  return (
    <>
      <Resizer size="dockH" label="Resize bottom panel" />
      <div style={{ height: dockH, flex: 'none', borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '5px 8px', flex: 'none' }}>
          <div {...tabs.list} aria-label="Inspection" style={{ display: 'flex', gap: 2 }}>
            {([['con', 'Console', c.length, errs ? 'var(--bug)' : 'var(--tx3)'], ['net', 'Network', n.length, 'var(--tx3)']] as const).map(([id, name, count, color]) => <button key={id} {...tabs.tab(id)} className={'g' + (dockTab === id ? ' on' : '')} style={{ height: 24, padding: '0 9px' }}>{name}<span className="m" style={{ color }}>{count}</span></button>)}
          </div>
          <span style={{ flex: 1 }} /><span className="e" style={{ fontSize: 12, color: 'var(--tx3)', paddingRight: 6 }}>{t.name}'s browser</span>
        </div>
        <div {...tabs.panel} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>{dockTab === 'con' ? <ConsoleList rows={c} {...list} /> : <NetworkTable rows={n} {...list} />}</div>
      </div>
    </>
  );
}

export function LiveView({ session: s }: { session: SessionSummary }) {
  const d = useDetail(s.id);
  const u = useStore(ui, (x) => ({ ti: x.ti, pin: x.pin, grid: x.grid, dock: x.dock, right: rightOpen(x) }));
  const now = useNow(isRunning(s)), total = Math.max(150_000, sessionClock(s, now));
  const findings = useMemo(() => indexById(d.findings), [d.findings]);
  const ti = Math.min(u.ti, s.testers.length - 1), t = s.testers[ti];
  const focus = useCallback((i: number) => ui.set({ ti: i, pin: null, grid: false }), []);
  const ids = s.testers.map((x) => x.id);
  const tabs = useTabs(ids, t?.id ?? '', (id) => ui.set({ ti: ids.indexOf(id), pin: null }), 'tester');
  const steers = useMemo(() => d.steers.filter((n) => n.testerId === t?.id), [d.steers, t?.id]);
  if (!t) return null;
  const events = d.events[t.id] ?? NO, k = u.pin === null ? events.length - 1 : Math.min(u.pin, events.length - 1), e = events[k];
  const url = splitUrl(e?.url ?? s.targetUrl), found = (x: ProbeEvent | undefined) => (x?.findingId ? findings.get(x.findingId) : undefined);
  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div {...tabs.list} aria-label="Testers" style={{ display: 'flex', flex: 'none', borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
          {s.testers.map((x, i) => <TesterTab key={x.id} t={x} total={total} events={d.events[x.id] ?? NO} findings={findings} sel={i === ti && !u.grid} tab={tabs.tab(x.id)} />)}
        </div>
        <div style={{ height: 38, flex: 'none', display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px 0 14px', borderBottom: '1px solid var(--line)' }}>
          <GlobeIcon />
          <span className="m e" style={{ flex: 1, color: 'var(--tx2)' }}><span style={{ color: 'var(--tx3)' }}>{url.host}</span>{url.path}</span>
          {u.pin !== null && e && <button className="b" onClick={() => ui.set({ pin: null })} style={{ height: 24, color: 'var(--warn)', borderColor: 'var(--warn)' }}>Viewing {mmss(e.t)}. Back to live</button>}
          <span className="m" style={{ color: 'var(--tx3)', whiteSpace: 'nowrap' }}>{size(t.w, t.h)}</span>
          <button className={'g' + (u.grid ? ' on' : '')} aria-pressed={u.grid} onClick={() => ui.set({ grid: !u.grid, pin: null })} title="G"><Icon d="grid" />All testers</button>
          {canRun(t) && <>
            {t.status !== 'queued' && <button className="g" onClick={() => toggleTester(t)}><Icon d={t.status === 'running' ? 'pause' : 'play'} />{t.status === 'running' ? 'Pause' : 'Resume'}</button>}
            <button className="g" onClick={() => stopTester(t)}><Icon d="stop" />Stop</button>
          </>}
        </div>
        <div {...tabs.panel} style={{ flex: 1, minHeight: 160, background: 'var(--well)', padding: 14, display: 'flex', gap: 12, position: 'relative' }}>
          {u.grid
            ? s.testers.map((x, i) => { const ev = d.events[x.id]?.at(-1); return (
              <button key={x.id} onClick={() => focus(i)} aria-label={'Focus ' + x.name} style={{ flex: `${x.w} 1 0`, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="e" style={{ width: '100%' }}><b style={{ fontWeight: 600 }}>{x.name}</b> <span style={{ color: 'var(--tx2)' }}>{testerLine(x)}</span></span>
                <span style={{ flex: 1, minHeight: 0, display: 'block', width: '100%' }}><TesterStage s={s} t={x} e={ev} finding={found(ev)} pinned={false} tagged={false} top /></span>
              </button>); })
            : <div key={t.id} style={{ flex: 1, minWidth: 0 }}><TesterStage s={s} t={t} e={e} finding={found(e)} pinned={u.pin !== null} tagged /></div>}
        </div>
        {u.dock && <Dock t={t} con={d.console[t.id] ?? NO} net={d.network[t.id] ?? NO} k={u.pin === null ? null : k} />}
      </div>
      {u.right && <TimelinePanel t={t} events={events} findings={findings} steers={steers} />}
    </div>
  );
}
