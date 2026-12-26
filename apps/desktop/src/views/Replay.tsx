import { type PointerEvent, memo, useMemo } from 'react';
import type { Finding, ProbeEvent, SessionSummary } from '@probe/contract';
import { Icon, Resizer, Seg, Ticks, useNow, useTabs } from '../components/parts.tsx';
import { RecordedFrames, Shot, Stage } from '../components/Stage.tsx';
import { StepRow, levelColor, statusColor, statusText } from '../components/StepRow.tsx';
import { range, useVirtual } from '../components/virtual.tsx';
import { SEV_COLOR, mmss, stageTag, toolCallText } from '../lib/format.ts';
import { indexById, isRunning, stepAt } from '../lib/select.ts';
import { type TickIn, marks, ticks } from '../lib/ticks.ts';
import { data, endOf, gotoNextBug, stepBy } from '../state/actions.ts';
import { player, seek, togglePlay } from '../state/player.ts';
import { useStore } from '../state/store.ts';
import { rightOpen, ui } from '../state/ui.ts';
import { OVER, tickItems } from './Live.tsx';

const NO: never[] = [];
const Time = () => <b style={{ fontWeight: 600 }}>{useStore(player, (p) => mmss(p.rt))}</b>;
function Playhead({ end }: { end: number }) {
  const rt = useStore(player, (p) => p.rt);
  return <div aria-hidden="true" data-playhead="" style={{ position: 'absolute', top: -4, bottom: 18, left: (Math.min(1, rt / end) * 100).toFixed(3) + '%', width: 0, borderLeft: '1.5px solid var(--tx)' }}><i style={{ position: 'absolute', top: 0, left: -5, width: 8.5, height: 8.5, borderRadius: '50%', background: 'var(--tx)' }} /></div>;
}
const Lane = memo(function Lane({ items, end, on }: { items: TickIn[]; end: number; on: boolean }) {
  // Recoloured when the playhead passes a step, not on every frame.
  const upTo = useStore(player, (p) => (items.length ? items[stepAt(items, p.rt)]!.t : 0));
  const list = useMemo(() => ticks(items, end, upTo + 10), [items, end, upTo]);
  return <div aria-hidden="true" style={{ height: 38, position: 'relative', borderBottom: '1px solid var(--line2)', opacity: on ? 1 : 0.55 }}><Ticks list={list} width={2} /></div>;
});
function Scrubber({ s, end, lanes }: { s: SessionSummary; end: number; lanes: TickIn[][] }) {
  const val = useStore(player, (p) => Math.round(Math.min(p.rt, end) / 1000));
  const scrub = (e: PointerEvent<HTMLInputElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget, r = el.getBoundingClientRect(), n = s.testers.length;
    el.focus({ preventScroll: true });
    const lane = Math.max(0, Math.min(n - 1, Math.floor(((e.clientY - r.top) / r.height) * n)));
    const at = (x: number) => Math.max(0, Math.min(end, ((x - r.left) / r.width) * end)), t = at(e.clientX);
    const near = lanes[lane]?.find((q) => Math.abs(q.t - t) < end * 0.006);
    ui.set({ ti: lane });
    seek(near ? near.t : t);
    const mv = (q: globalThis.PointerEvent) => seek(at(q.clientX));
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  return <input type="range" aria-label="Playback position" aria-valuetext={mmss(val * 1000) + ' of ' + mmss(end)} min={0} max={Math.round(end / 1000)} step={1} value={val} onChange={(e) => seek(Number(e.target.value) * 1000)} onPointerDown={scrub} style={{ position: 'absolute', inset: '0 0 18px', width: '100%', height: 'auto', margin: 0, opacity: 0, cursor: 'ew-resize' }} />;
}
function PlayButton() {
  const on = useStore(player, (p) => p.playing);
  return <button className="b p" aria-label={on ? 'Pause' : 'Play'} title="Space" onClick={togglePlay} style={{ width: 38 }}><Icon d={on ? 'pause' : 'play'} /></button>;
}

const goTo = (e: ProbeEvent) => seek(e.t);
function EventList({ events, i, findings, resetKey }: { events: ProbeEvent[]; i: number; findings: Map<string, Finding>; resetKey: string }) {
  const keys = useMemo(() => events.map((e) => e.id), [events]), v = useVirtual({ keys, estimate: 29, focusIndex: i, resetKey });
  return (
    <div ref={v.box} className="vl" style={{ flex: '1 1 45%', padding: '6px 0', minHeight: 0 }}>
      <div style={{ height: v.before }} />
      {range(v.first, v.last).map((j) => { const e = events[j]!, f = e.findingId ? findings.get(e.findingId) : undefined; return <div key={e.id} data-vi={j}><StepRow e={e} on={j === i} current future={j > i} onPick={goTo} label={f && f.severity + ': ' + f.title} labelColor={f && SEV_COLOR[f.severity]} /></div>; })}
      <div style={{ height: v.after }} />
    </div>
  );
}
const line = { width: '100%', borderRadius: 0, borderBottom: '1px solid var(--line)' } as const;
/** Everything up to the current step, newest first. */
function UpTo<T extends { id: string; t: number; k: number }>({ rows, k, render, none }: { rows: T[]; k: number; render: (r: T) => React.ReactNode; none: string }) {
  const seen = useMemo(() => rows.filter((r) => r.k <= k).reverse(), [rows, k]), keys = useMemo(() => seen.map((r) => r.id), [seen]);
  const v = useVirtual({ keys, estimate: 34 });
  return <div ref={v.box} className="vl" style={{ flex: 1, minHeight: 0 }}><div style={{ height: v.before }} />{range(v.first, v.last).map((i) => <div key={seen[i]!.id} data-vi={i}>{render(seen[i]!)}</div>)}<div style={{ height: v.after }} />{!seen.length && <div style={{ padding: '6px 14px', color: 'var(--tx3)', fontSize: 12 }}>{none}</div>}</div>;
}
const INSP = [['shot', 'Screenshots'], ['call', 'Tool call'], ['con', 'Console'], ['net', 'Network']] as const;

export function ReplayView({ session: s }: { session: SessionSummary }) {
  const d = useStore(data, (x) => x.details[s.id])!;
  const u = useStore(ui, (x) => ({ ti: x.ti, insp: x.insp, rightW: x.rightW, right: !x.narrow || rightOpen(x), over: x.width < 700, lane: x.width - (x.side && !x.narrow ? x.sideW : 0) - (!x.narrow || rightOpen(x) ? x.rightW : 0) - 120 }));
  useNow(isRunning(s));
  const end = endOf(s), findings = useMemo(() => indexById(d.findings), [d.findings]);
  const ti = Math.min(u.ti, s.testers.length - 1), t = s.testers[ti]!;
  const events = d.events[t.id] ?? NO;
  const i = useStore(player, (p) => stepAt(events, p.rt)), speed = useStore(player, (p) => p.speed);
  // Keyed by the IDs, because `s.testers` is a new array on every session update.
  const ids = s.testers.map((x) => x.id).join();
  const lanes = useMemo(() => ids.split(',').map((id) => tickItems(d.events[id] ?? NO, findings)), [ids, d.events, findings]);
  const tabs = useTabs(INSP.map((x) => x[0]), u.insp, (insp) => ui.set({ insp }), 'insp');
  const e = events[i], prev = events[i - 1], f = e?.findingId ? findings.get(e.findingId) : undefined;
  const tag = f ? f.note : e ? stageTag(t.name, e) : '', none = t.name + ' has not taken a step yet';
  const shot = (label: string, x: ProbeEvent | undefined, empty: string) => <div><div style={{ fontSize: 12, color: 'var(--tx3)', marginBottom: 5 }}>{label}</div><div style={{ height: t.w < 600 ? 300 : 190, background: 'var(--well)' }}><Stage w={t.w} h={t.h} alt={label + (x ? ', ' + x.path : '')}><Shot sessionId={s.id} file={x?.screenshot ?? null} empty={empty} /></Stage></div></div>;
  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, minHeight: 160, background: 'var(--well)', padding: 14 }}>
          <Stage key={t.id} w={t.w} h={t.h} box={e?.box ?? f?.box ?? null} pointer={e?.pointer ?? null} bug={!!f} tag={tag} alt={e ? 'Recording at ' + e.path + '. ' + tag : none}>
            <Shot sessionId={s.id} file={e?.screenshot ?? null} empty={e ? undefined : none} />
            {t.hasFrames && <RecordedFrames sessionId={s.id} testerId={t.id} growing={t.status === 'running'} />}
          </Stage>
        </div>
        <div style={{ height: 44, flex: 'none', borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 4, padding: '0 12px', overflowX: 'auto' }}>
          <button className="g" aria-label="Previous step" title="Left arrow" onClick={() => stepBy(-1)}><Icon d="prev" /></button>
          <PlayButton />
          <button className="g" aria-label="Next step" title="Right arrow" onClick={() => stepBy(1)}><Icon d="next" /></button>
          <span className="m" style={{ margin: '0 12px 0 8px', whiteSpace: 'nowrap' }}><Time /> <span style={{ color: 'var(--tx3)' }}>/ {mmss(end)}</span></span>
          <div style={{ flex: 'none' }}><Seg label="Playback speed" mono height={24} value={speed} onPick={(n) => player.set({ speed: n })} options={[0.5, 1, 2, 4].map((n) => ({ id: n, n: n + '×' }))} /></div>
          <span style={{ flex: 1 }} />
          <button className="b" onClick={gotoNextBug} title="B">Next bug</button>
        </div>
        <div style={{ flex: 'none', maxHeight: '40%', overflowY: 'auto', overflowX: 'hidden', borderTop: '1px solid var(--line)', padding: '10px 14px 8px', display: 'flex' }}>
          <div style={{ width: 92, flex: 'none', display: 'flex', flexDirection: 'column' }}>{s.testers.map((x, j) => <button key={x.id} className={'g' + (j === ti ? ' on' : '')} aria-pressed={j === ti} onClick={() => ui.set({ ti: j })} style={{ height: 38, flex: 'none', justifyContent: 'flex-start', fontWeight: 500, marginRight: 8 }}>{x.name}</button>)}</div>
          <div style={{ flex: 1, minWidth: 0, position: 'relative', height: 'fit-content' }}>
            {s.testers.map((x, j) => <Lane key={x.id} items={lanes[j]!} end={end} on={j === ti} />)}
            <div aria-hidden="true" style={{ position: 'relative', height: 20 }}>{marks(end, u.lane).map((m) => <span key={m} className="m" style={{ position: 'absolute', left: (m / end) * 100 + '%', top: 5, color: 'var(--tx3)' }}>{mmss(m)}</span>)}</div>
            <Playhead end={end} />
            <Scrubber s={s} end={end} lanes={lanes} />
          </div>
        </div>
      </div>
      {u.right && <>
        {!u.over && <Resizer size="rightW" label="Resize inspector" />}
        <aside aria-label="Events and inspector" style={{ width: u.rightW, flex: 'none', borderLeft: '1px solid var(--line)', display: 'flex', flexDirection: 'column', minHeight: 0, ...(u.over ? OVER : {}) }}>
          <EventList events={events} i={events.length ? i : -1} findings={findings} resetKey={t.id} />
          <div style={{ flex: '1 1 55%', minHeight: 0, borderTop: '1px solid var(--line)', display: 'flex', flexDirection: 'column' }}>
            <div {...tabs.list} aria-label="Step inspector" style={{ display: 'flex', gap: 1, padding: '5px 8px', flex: 'none' }}>{INSP.map(([id, n]) => <button key={id} {...tabs.tab(id)} className={'g' + (u.insp === id ? ' on' : '')} style={{ height: 24, padding: '0 8px' }}>{n}</button>)}</div>
            <div {...tabs.panel} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              {u.insp === 'shot' && <div style={{ flex: 1, overflow: 'auto', padding: '6px 14px 14px', display: 'flex', flexDirection: 'column', gap: 12 }}>{shot('Before', prev, 'Nothing before the first step')}{shot('After', e, none)}</div>}
              {u.insp === 'call' && <pre className="m" tabIndex={0} style={{ margin: 0, padding: '8px 14px', flex: 1, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.65, color: 'var(--tx2)' }}>{e ? toolCallText(e, t.modelLabel, t.w, t.h) : none}</pre>}
              {u.insp === 'con' && <UpTo rows={d.console[t.id] ?? NO} k={e?.k ?? 0} none="Nothing in the console up to here." render={(c) => <button className="r m" onClick={() => seek(events[c.k]?.t ?? c.t)} style={{ ...line, display: 'block', padding: '7px 14px', color: levelColor(c.level), overflowWrap: 'anywhere' }}><span style={{ color: 'var(--tx3)' }}>{mmss(c.t)} {c.source}</span><br />{c.message}</button>} />}
              {u.insp === 'net' && <UpTo rows={d.network[t.id] ?? NO} k={e?.k ?? 0} none="No requests up to here." render={(n) => (
                <>
                  <button className="r m" title={n.url} onClick={() => seek(events[n.k]?.t ?? n.t)} style={{ ...line, display: 'flex', gap: 10, padding: '6px 14px' }}><span style={{ color: 'var(--tx3)', width: 30, flex: 'none' }}>{mmss(n.t)}</span><span style={{ width: 38, flex: 'none' }}>{n.method}</span><span className="e" style={{ flex: 1 }}>{n.path}</span><span style={{ color: statusColor(n) }}>{statusText(n)}</span></button>
                  {(n.requestBody || n.responseBody) && n.k === e?.k && <pre className="m" style={{ margin: 0, padding: '6px 14px 8px 54px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: 'var(--tx2)', borderBottom: '1px solid var(--line)', maxHeight: 200, overflow: 'auto' }}>{[n.requestBody && 'request\n' + n.requestBody, n.responseBody && 'response\n' + n.responseBody].filter(Boolean).join('\n\n')}</pre>}
                </>)} />}
            </div>
          </div>
        </aside>
      </>}
    </div>
  );
}
