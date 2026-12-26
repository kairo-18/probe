import { type PointerEvent, memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { MapNode, SessionSummary } from '@probe/contract';
import { Icon, Quiet } from '../components/parts.tsx';
import { SEV_COLOR, mmss, stepText } from '../lib/format.ts';
import { NODE_H, NODE_W, STATUS_COLOR, STATUS_ICON, activityAt, bounds, fitView, onJourney, route, sendHereText, viewportFor, zoomAt } from '../lib/mapview.ts';
import { bySeverity, isActive } from '../lib/select.ts';
import { bindMap, data, go, openFinding, openStep, zoomMap } from '../state/actions.ts';
import { edit } from '../state/form.ts';
import { useStore } from '../state/store.ts';
import { rightOpen, ui } from '../state/ui.ts';
import { OVER } from './Live.tsx';

const LEGEND = [['tested', 'Tested'], ['unexplored', 'Unexplored'], ['failed', 'Failed']] as const;
const WORD = { tested: 'Tested', unexplored: 'Unexplored', failed: 'Failed path' };
const small = { width: 13, height: 13 };
const Mark = ({ s }: { s: MapNode['status'] }) => <Icon style={{ ...small, color: STATUS_COLOR[s] }}><path d={STATUS_ICON[s]} /></Icon>;

const pickNode = (id: string) => ui.set({ node: id });
const Node = memo(function Node({ n, on, op, who }: { n: MapNode; on: boolean; op: number; who: string }) {
  return (
    <button onClick={() => pickNode(n.id)} aria-pressed={on} title={n.name + '  ' + n.path} style={{ position: 'absolute', left: n.x, top: n.y, width: NODE_W, height: NODE_H, padding: '0 9px', background: on ? 'var(--raise)' : 'var(--bg)', border: `1px ${n.status === 'unexplored' ? 'dashed' : 'solid'} ${on ? 'var(--tx)' : n.status === 'failed' ? 'var(--bug)' : 'var(--line2)'}`, borderRadius: n.kind === 'state' ? 14 : 4, opacity: op, display: 'flex', alignItems: 'center', gap: 8, boxShadow: on ? '0 0 0 1px var(--tx)' : 'none' }}>
      <Mark s={n.status} />
      <span style={{ flex: 1, minWidth: 0 }}><span className="e" style={{ display: 'block', fontWeight: 600, fontSize: 12.5, lineHeight: '16px' }}>{n.name}</span><span className="m e" style={{ display: 'block', fontSize: 11, lineHeight: '15px', color: 'var(--tx3)' }}>{n.path}</span></span>
      <span className="sr">{WORD[n.status]}</span>
      {who && <span className="e" style={{ position: 'absolute', right: 6, top: -9, maxWidth: 138, background: 'var(--live)', color: 'var(--btx)', fontSize: 11, lineHeight: '16px', fontWeight: 600, padding: '0 6px', borderRadius: 3 }}>{who}</span>}
    </button>
  );
});

export function MapView({ session: s }: { session: SessionSummary }) {
  const d = useStore(data, (x) => x.details[s.id])!, { map, events, findings } = d;
  const u = useStore(ui, (x) => ({ node: x.node, journey: x.journey, hide: x.hide, view: x.mapView, right: !x.narrow || rightOpen(x), over: x.width < 700 }));
  const box = useRef<HTMLDivElement>(null), moved = useRef(false), empty = !map.nodes.length;
  const latest = useRef(map.nodes);
  latest.current = map.nodes;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => { moved.current = false; ui.set({ mapView: fitView(latest.current, el.clientWidth, el.clientHeight) }); };
    const measure = () => { bindMap({ w: el.clientWidth, h: el.clientHeight }, fit); if (!moved.current && el.clientWidth) fit(); };
    moved.current = !!ui.get().mapView;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // Wheel pans, pinch (or Ctrl and wheel) zooms at the pointer. React's wheel listener is passive, hence this one.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      moved.current = true;
      const r = el.getBoundingClientRect(), unit = e.deltaMode === 1 ? 16 : 1;
      ui.set((x) => (!x.mapView ? {} : { mapView: e.ctrlKey || e.metaKey ? zoomAt(x.mapView, x.mapView.k * Math.exp(-e.deltaY * unit * 0.01), e.clientX - r.left, e.clientY - r.top) : { ...x.mapView, x: x.mapView.x - e.deltaX * unit, y: x.mapView.y - e.deltaY * unit } }));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('wheel', wheel); bindMap({ w: 0, h: 0 }, () => {}); };
  }, [empty]);
  // While testers discover pages the view keeps fitting, until the user moves it.
  useEffect(() => { const el = box.current; if (el && !moved.current) ui.set({ mapView: fitView(map.nodes, el.clientWidth, el.clientHeight) }); }, [map.nodes]);

  const by = useMemo(() => new Map(map.nodes.map((n) => [n.id, n])), [map.nodes]);
  const edges = useMemo(() => map.edges.flatMap((e) => { const a = by.get(e.from), b = by.get(e.to); return a && b ? [{ a, b, d: route(a, b, map.nodes), key: e.from + '>' + e.to }] : []; }), [map.edges, map.nodes, by]);
  const who = useMemo(() => { const out: Record<string, string> = {}; for (const t of s.testers) if (t.status === 'running' || t.status === 'paused') { const at = events[t.id]?.findLast((e) => e.mapNodeId)?.mapNodeId; if (at) out[at] = out[at] ? out[at] + ', ' + t.name : t.name; } return out; }, [s.testers, events]);
  if (empty) return <Quiet>{isActive(s) ? 'Pages appear here as testers reach them.' : 'No page was reached in this session.'}</Quiet>;

  const J = map.journeys.find((j) => j.name === u.journey)?.nodeIds ?? null;
  const sel = by.get(u.node ?? '') ?? map.nodes.find((n) => n.findingIds.length && n.kind === 'page') ?? map.nodes[0]!;
  const acts = activityAt(map, sel.id, events, 9), finds = bySeverity(findings.filter((f) => sel.findingIds.includes(f.id)));
  const b = bounds(map.nodes), v = u.view ?? { x: 0, y: 0, k: 1 };
  const pan = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    const x0 = e.clientX - v.x, y0 = e.clientY - v.y, el = e.currentTarget;
    moved.current = true; el.style.cursor = 'grabbing';
    const mv = (q: globalThis.PointerEvent) => ui.set((x) => (x.mapView ? { mapView: { ...x.mapView, x: q.clientX - x0, y: q.clientY - y0 } } : {}));
    const up = () => { el.style.cursor = 'grab'; window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  const zoom = (z: number) => () => { moved.current = true; zoomMap(z); };
  const sendHere = () => {
    const project = data.get().projects.find((p) => p.id === s.projectId), used = Object.values(events).flat().filter((e) => e.mapNodeId === sel.id).map((e) => s.testers.find((t) => t.id === e.testerId)!.viewport);
    edit({ ...(project?.kind === 'project' ? { mode: 'project' as const, projectId: project.id } : { mode: 'url' as const, url: s.targetUrl }), count: 1, strats: ['exploratory'], views: viewportFor(used, s.viewports), text: sendHereText(sel) });
    go('new');
  };
  return (
    <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', position: 'relative' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div style={{ minHeight: 44, flex: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, padding: '6px 12px', borderBottom: '1px solid var(--line)' }}>
          {map.journeys.length > 0 && <span style={{ color: 'var(--tx3)', marginRight: 4 }}>Journeys</span>}
          {map.journeys.map((j) => <button key={j.name} className={'g' + (u.journey === j.name ? ' on' : '')} aria-pressed={u.journey === j.name} onClick={() => ui.set({ journey: u.journey === j.name ? '' : j.name })} style={{ height: 26, padding: '0 9px', maxWidth: 260 }}><span className="e">{j.name}</span></button>)}
          <span style={{ flex: 1 }} />
          {LEGEND.map(([k, n]) => <button key={k} className="g" aria-pressed={!u.hide[k]} onClick={() => ui.set({ hide: { ...u.hide, [k]: !u.hide[k] } })} style={{ height: 26, padding: '0 8px', opacity: u.hide[k] ? 0.45 : 1 }}><Mark s={k} />{n} <span className="m">{map.nodes.filter((x) => x.status === k).length}</span></button>)}
        </div>
        <div ref={box} data-map="" onPointerDown={pan} style={{ flex: 1, minHeight: 0, background: 'var(--well)', position: 'relative', overflow: 'hidden', cursor: 'grab', touchAction: 'none' }}>
          <div style={{ position: 'absolute', left: v.x, top: v.y, width: b.x1, height: b.y1, transform: `scale(${v.k})`, transformOrigin: '0 0' }}>
            <svg aria-hidden="true" width={Math.max(1, b.x1)} height={Math.max(1, b.y1)} style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
              {edges.map(({ a, b: z, d: path, key }) => { const inJ = !!J && onJourney(J, a.id, z.id); return <path key={key} d={path} fill="none" stroke={inJ ? 'var(--tx)' : z.status === 'failed' ? 'var(--bug)' : z.status === 'tested' ? 'var(--tx3)' : 'var(--line2)'} strokeWidth={inJ ? 2.2 : 1.3} strokeDasharray={z.status === 'unexplored' ? '4 4' : 'none'} opacity={u.hide[z.status] || u.hide[a.status] ? 0.12 : J && !inJ ? 0.35 : 1} />; })}
            </svg>
            {map.nodes.map((n) => <Node key={n.id} n={n} on={n === sel} op={u.hide[n.status] ? 0.12 : J && !J.includes(n.id) ? 0.35 : 1} who={who[n.id] ?? ''} />)}
          </div>
          <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', background: 'var(--bg)', border: '1px solid var(--line2)', borderRadius: 6 }}>
            <button className="g" aria-label="Zoom out" title="−" onClick={zoom(-0.1)}><Icon d="minus" /></button>
            <button className="g m" title="Reset view  0" onClick={() => { moved.current = false; const el = box.current!; ui.set({ mapView: fitView(map.nodes, el.clientWidth, el.clientHeight) }); }} style={{ width: 46 }}>{Math.round(v.k * 100)}%</button>
            <button className="g" aria-label="Zoom in" title="+" onClick={zoom(0.1)}><Icon d="plus" /></button>
          </div>
        </div>
      </div>
      {u.right && (
        <aside aria-label="Selected page" style={{ width: 296, flex: 'none', borderLeft: '1px solid var(--line)', overflow: 'auto', padding: '16px 0', ...(u.over ? OVER : {}) }}>
          <div style={{ padding: '0 16px 14px', overflowWrap: 'anywhere' }}>
            <div style={{ fontSize: 12, color: STATUS_COLOR[sel.status], fontWeight: 500 }}>{WORD[sel.status]}</div>
            <h2 style={{ margin: '2px 0', fontSize: 17, fontWeight: 600, letterSpacing: '-0.01em' }}>{sel.name}</h2><div className="m" style={{ color: 'var(--tx3)' }}>{sel.path}</div>
            <p style={{ margin: '10px 0 0', color: 'var(--tx2)' }}>{sel.status === 'unexplored' ? 'No tester has reached this ' + sel.kind + ' in this session.' : sel.description}</p>
            <button className="b" onClick={sendHere} style={{ marginTop: 12 }}>Send a tester here</button>
          </div>
          {finds.length > 0 && <><h3 className="h3" style={{ padding: '12px 16px 0', borderTop: '1px solid var(--line)' }}>Bugs</h3>{finds.map((f) => <button key={f.id} className="r" onClick={() => void openFinding(f.id, s.id)} style={{ display: 'flex', gap: 10, width: '100%', borderRadius: 0, padding: '6px 16px' }}><span style={{ width: 50, flex: 'none', fontSize: 12, lineHeight: '19px', color: SEV_COLOR[f.severity] }}>{f.severity}</span><span style={{ flex: 1, minWidth: 0, fontWeight: 500, overflowWrap: 'anywhere' }}>{f.title}</span></button>)}</>}
          {acts.length > 0 && <><h3 className="h3" style={{ padding: '12px 16px 0', marginTop: 12, borderTop: '1px solid var(--line)' }}>What testers did here</h3>{acts.map((e) => <button key={e.id} className="r" onClick={() => openStep(e.testerId, e.t)} title="Open in replay" style={{ display: 'flex', gap: 10, width: '100%', borderRadius: 0, padding: '4px 16px' }}><span className="e" style={{ width: 50, flex: 'none', color: 'var(--tx3)', fontSize: 12, lineHeight: '19px' }}>{s.testers.find((t) => t.id === e.testerId)?.name}</span><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{stepText(e)}</span><span className="m" style={{ color: 'var(--tx3)', lineHeight: '19px' }}>{mmss(e.t)}</span></button>)}</>}
        </aside>
      )}
    </div>
  );
}
