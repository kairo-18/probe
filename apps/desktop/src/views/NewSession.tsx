import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { HarnessInfo, LaunchPlan, ModelInfo, Strategy, ViewportName } from '@probe/contract';
import { client } from '../api/client.ts';
import { FolderField } from '../app/Dialogs.tsx';
import { mod } from '../bridge.ts';
import { Icon, Seg } from '../components/parts.tsx';
import { bareUrl, size } from '../lib/format.ts';
import { filterModels, sortModels } from '../lib/models.ts';
import { budgetApplies, planCommand, planSummary, planTesters } from '../lib/plan.ts';
import { data, go, loadHarnesses, setSettings } from '../state/actions.ts';
import { type FormState, edit, form, launch, modeOf, modelOf, pickable, projectOf, toInput } from '../state/form.ts';
import { useStore } from '../state/store.ts';

const STRATS: Array<[Strategy, string, string]> = [
  ['exploratory', 'Exploratory', 'Wander like a new visitor and follow whatever looks interesting'], ['functional', 'Functional', 'Complete the journeys you describe, step by step'],
  ['edge-cases', 'Edge cases', 'Enter odd values, repeat actions, go back at the wrong time'], ['responsive', 'Responsive', 'Repeat the journey on small screens and check reach and overlap'],
];
const VIEWS: Array<[ViewportName, string, string]> = [['desktop', 'Desktop', '1280 × 800'], ['tablet', 'Tablet', '768 × 1024'], ['phone', 'Phone', '390 × 844']];
const flip = <T,>(list: readonly T[], x: T): T[] => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
const radio = (on: boolean) => ({ width: 9, height: 9, borderRadius: '50%', border: '1.5px solid var(--tx2)', background: on ? 'var(--tx)' : 'transparent', flex: 'none' }) as const;
const whole = (f: FormState) => f;

function Target({ f }: { f: FormState }) {
  const projects = useStore(data, (d) => d.projects), mode = modeOf(f, projects), list = pickable(projects), cur = projectOf(f, projects);
  return (
    <fieldset className="fs"><legend>Target</legend><div className="fb">
      <Seg label="Target type" value={mode} onPick={(m) => edit({ mode: m })} options={[{ id: 'project', n: 'Project', off: !list.length }, { id: 'create', n: 'New project' }, { id: 'url', n: 'URL only' }]} />
      {mode === 'project' && <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid var(--line2)', borderRadius: 6, overflow: 'hidden' }}>
        {list.map((p) => <button key={p.id} type="button" className={'r' + (p === cur ? ' on' : '')} aria-pressed={p === cur} onClick={() => edit({ projectId: p.id })} style={{ borderRadius: 0, display: 'flex', gap: 12, padding: '9px 12px', alignItems: 'center' }}><i aria-hidden="true" style={radio(p === cur)} /><b style={{ fontWeight: 600 }}>{p.name}</b><span className="m e" style={{ flex: 1, color: 'var(--tx3)' }}>{p.path ?? 'No folder'}</span><span className="m" style={{ color: 'var(--tx2)' }}>{bareUrl(p.url)}</span></button>)}
      </div>}
      {mode === 'create' && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}>
        <label className="lb">Project name<input className="in" value={f.newName} onChange={(e) => edit({ newName: e.target.value })} placeholder="skerry-kiosk" /></label>
        <FolderField value={f.newPath} onChange={(newPath) => edit({ newPath, ...(f.newName ? {} : { newName: newPath.split(/[\\/]/).filter(Boolean).at(-1) ?? '' }) })} placeholder="~/code/skerry-kiosk" />
        <label className="lb">Start command<input className="in m" value={f.newCmd} onChange={(e) => edit({ newCmd: e.target.value })} /></label>
        <label className="lb">App URL<input className="in m" value={f.url} onChange={(e) => edit({ url: e.target.value })} /></label>
      </div>}
      {mode === 'url' && <label className="lb">Application URL<input className="in m" value={f.url} onChange={(e) => edit({ url: e.target.value })} /></label>}
    </div></fieldset>
  );
}

function ModelRow({ m, on, tab, index }: { m: ModelInfo; on: boolean; tab: boolean; index: number }) {
  const off = m.policy === 'blocked';
  return (
    <div role="option" aria-selected={on} aria-disabled={off} data-i={index} tabIndex={tab ? 0 : -1} className={'opt' + (on ? ' on' : '')} onClick={() => { if (!off) edit({ modelRef: m.ref }); }}>
      <i aria-hidden="true" className="dim" style={radio(on)} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="dim" style={{ display: 'flex', gap: 12, alignItems: 'baseline' }}><b className="e" style={{ fontWeight: 600, flex: '0 1 auto' }}>{m.label}</b><span className="m e" style={{ flex: 1, color: 'var(--tx3)' }}>{m.providerId}</span><span className="e" style={{ fontSize: 12, color: 'var(--tx2)', flex: 'none', maxWidth: '55%' }}>{m.billingLabel}</span></span>
        {m.policy !== 'ok' && m.policyNote && <span style={{ display: 'block', fontSize: 12, color: off ? 'var(--tx2)' : 'var(--warn)' }}>{m.policyNote}</span>}
      </span>
    </div>
  );
}
function harnessHelp(h: HarnessInfo): string {
  if (h.status === 'not-found') return h.label + ' was not found on your PATH. Install it, or point Probe to it in Settings.';
  if (h.status === 'signed-out') return h.label + ' has no provider signed in. ' + (h.id === 'opencode' ? 'Run “opencode auth login” in a terminal' : 'Start “pi” in a terminal and use /login') + ', then check again.';
  if (h.status === 'error') return h.detail;
  return h.label + ' offers no models yet. Sign in to a provider there, then check again.';
}
function ModelPicker({ f }: { f: FormState }) {
  const { harnesses, state, problem, saved } = useStore(data, (d) => ({ harnesses: d.harnesses, state: d.harnessState, problem: d.harnessProblem, saved: d.settings.modelRef }));
  const cur = modelOf(f), list = useRef<HTMLDivElement>(null);
  const id = f.harness ?? cur?.harness ?? harnesses.find((h) => h.status === 'ready')?.id ?? harnesses[0]?.id, h = harnesses.find((x) => x.id === id);
  const models = useMemo(() => filterModels(sortModels(h?.models ?? []), f.filter), [h, f.filter]);
  const at = models.findIndex((m) => m.ref === cur?.ref);
  // Bring the preselected model into view inside the list, without moving the page.
  useEffect(() => { const el = list.current, row = el?.querySelector<HTMLElement>('[aria-selected=true]'); if (el && row && (row.offsetTop < el.scrollTop || row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight)) el.scrollTop = row.offsetTop; }, [h, f.filter]);
  const again = <button type="button" className="b" disabled={state === 'loading'} onClick={() => void loadHarnesses(true)}>{state === 'loading' ? 'Checking' : 'Check again'}</button>;
  const settings = <button type="button" className="b" onClick={() => go('settings', { tab: 'cli' })}>Open settings</button>;
  const key = (e: KeyboardEvent) => {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key], from = Number((document.activeElement as HTMLElement).dataset.i ?? -1);
    if (e.key === ' ' || (e.key === 'Enter' && !e.metaKey && !e.ctrlKey)) { const m = models[from]; if (m && m.policy !== 'blocked') { e.preventDefault(); edit({ modelRef: m.ref }); } return; }
    if (!d) return;
    e.preventDefault();
    const n = Math.max(0, Math.min(models.length - 1, from + d)), m = models[n];
    list.current?.querySelector<HTMLElement>(`[data-i="${n}"]`)?.focus();
    if (m && m.policy !== 'blocked') edit({ modelRef: m.ref });
  };
  if (!harnesses.length && state === 'loading') return <div style={{ color: 'var(--tx2)', padding: '6px 0' }}>Looking for OpenCode and PI on this computer</div>;
  if (!harnesses.length) return <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}><span style={{ color: 'var(--warn)' }}>{problem || 'Probe could not look for OpenCode and PI.'}</span>{again}</div>;
  if (harnesses.every((x) => x.status === 'not-found')) return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
      <span style={{ color: 'var(--tx2)' }}>Testers think through OpenCode or PI, using the account you already have there. Neither was found on your PATH. Install one from <span className="m">opencode.ai</span> or <span className="m">pi.dev</span>, or tell Probe where it is.</span>
      <span style={{ display: 'flex', gap: 6 }}>{again}{settings}</span>
    </div>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Seg label="Harness" value={id!} onPick={(x) => edit({ harness: x })} options={harnesses.map((x) => ({ id: x.id, n: <>{x.label} <span className="m" style={{ color: 'var(--tx3)' }}>{x.status === 'ready' ? x.models.length : x.status === 'not-found' ? 'not found' : x.status === 'signed-out' ? 'signed out' : 'error'}</span></> }))} />
      {h && (h.status !== 'ready' || !h.models.length) ? <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}><span style={{ color: h.status === 'error' ? 'var(--warn)' : 'var(--tx2)' }}>{harnessHelp(h)}</span><span style={{ display: 'flex', gap: 6 }}>{again}{h.status === 'not-found' && settings}</span></div> : (
        <div style={{ border: '1px solid var(--line2)', borderRadius: 6, overflow: 'hidden' }}>
          {(h?.models.length ?? 0) > 6 && <input className="in" aria-label="Filter models" value={f.filter} onChange={(e) => edit({ filter: e.target.value })} placeholder={`Filter ${h!.models.length} models by name, provider or billing`} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus(); } if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) e.preventDefault(); }} style={{ border: 0, borderBottom: '1px solid var(--line)', borderRadius: 0 }} />}
          <div ref={list} role="listbox" aria-label="Model" onKeyDown={key} style={{ maxHeight: 150, overflow: 'auto', position: 'relative' }}>
            {models.map((m, i) => <ModelRow key={m.ref} m={m} on={m.ref === cur?.ref} index={i} tab={i === (at < 0 ? 0 : at)} />)}
            {!models.length && <div style={{ padding: '9px 12px', color: 'var(--tx2)' }}>No model matches. Try a provider name.</div>}
          </div>
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center', minHeight: 24, fontSize: 12, color: 'var(--tx2)' }}>
        <span>{cur ? <>Testers use <b style={{ fontWeight: 600, color: 'var(--tx)' }}>{cur.label}</b> through {harnesses.find((x) => x.id === cur.harness)?.label}.</> : 'No model is chosen. Models that are billed per use are never chosen for you.'}</span>
        {cur && cur.ref !== saved && <button type="button" className="g" style={{ height: 24, fontSize: 12 }} onClick={() => setSettings({ modelRef: cur.ref, harness: cur.harness })}>Make it the default</button>}
      </div>
    </div>
  );
}

function usePlan(f: FormState, ref: string | undefined): LaunchPlan | null {
  const [plan, setPlan] = useState<LaunchPlan | null>(null);
  const input = toInput(f), key = JSON.stringify(input), ready = !!ref && input.strategies.length > 0 && input.viewports.length > 0;
  useEffect(() => {
    if (!ready) { setPlan(null); return; }
    let live = true;
    const timer = setTimeout(() => { client().call('session.plan', JSON.parse(key)).then((p) => { if (live) setPlan(p); }, () => { if (live) setPlan(null); }); }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [key, ready]);
  return plan;
}

export function NewSession() {
  // Settings and harnesses are selected only to re-render: modelOf and toInput read them from the store.
  const f = useStore(form, whole), { projects } = useStore(data, (d) => ({ settings: d.settings, projects: d.projects, harnesses: d.harnesses }));
  const model = modelOf(f), plan = usePlan(f, model?.ref), input = toInput(f), metered = budgetApplies(model?.billing ?? null);
  const testers = plan?.testers.length === input.testers ? plan.testers : planTesters(f.strats, f.views, input.testers);
  const mode = modeOf(f, projects), target = mode === 'project' ? projectOf(f, projects)?.name ?? '' : f.url;
  const range = (name: string, min: number, max: number, step: number, v: number, text: string, set: (n: number) => void) => (
    <label key={name} style={{ display: 'grid', gridTemplateColumns: '92px minmax(80px, 1fr) 78px', gap: 14, alignItems: 'center' }}><span>{name}</span><input type="range" min={min} max={max} step={step} value={v} onChange={(e) => set(Number(e.target.value))} style={{ width: '100%', accentColor: 'var(--btn)' }} /><span className="m" style={{ textAlign: 'right' }}>{text}</span></label>
  );
  return (
    <form className="ask" onSubmit={(e: FormEvent) => { e.preventDefault(); void launch(); }} style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'stretch' }}>
      <div style={{ flex: '999 1 520px', minWidth: 0, padding: '34px 40px 48px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}><div style={{ width: '100%', maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 26 }}>
        <h2 style={{ margin: 0, fontSize: 26, lineHeight: 1.2, fontWeight: 600, letterSpacing: '-0.02em' }}>Find what breaks.</h2>
        <Target f={f} />
        <fieldset className="fs"><legend>Instructions</legend><div className="fb"><label><span className="sr">Testing instructions</span><textarea className="in" rows={4} value={f.text} onChange={(e) => edit({ text: e.target.value })} placeholder="Sign up the way a first-time visitor would, then try to break the form. Include login details if the testers need them." style={{ height: 'auto', padding: '9px 10px', resize: 'vertical', lineHeight: 1.5, display: 'block' }} /></label></div></fieldset>
        <fieldset className="fs"><legend>Strategies</legend><div className="fb" style={{ gap: 0 }}>{STRATS.map(([id, n, d]) => { const on = f.strats.includes(id); return (
          <button key={id} type="button" role="checkbox" aria-checked={on} className="r" onClick={() => edit({ strats: flip(f.strats, id) })} style={{ display: 'flex', gap: 11, padding: '7px 8px', marginLeft: -8, alignItems: 'center' }}><span aria-hidden="true" className="ck" style={{ background: on ? 'var(--btn)' : 'transparent', borderColor: on ? 'var(--btn)' : 'var(--line2)' }}><Icon d="check" style={{ width: 12, height: 12, color: 'var(--btx)', strokeWidth: 2.2, visibility: on ? undefined : 'hidden' }} /></span><b style={{ fontWeight: 600, width: 92 }}>{n}</b><span style={{ color: 'var(--tx2)', flex: 1, minWidth: 0 }}>{d}</span></button>); })}</div></fieldset>
        <fieldset className="fs"><legend>Viewports</legend><div className="fb"><Seg label="Viewports" value={f.views} onPick={(v) => edit({ views: flip(f.views, v) })} options={VIEWS.map(([id, n, d]) => ({ id, n: <>{n} <span className="m" style={{ color: 'var(--tx3)' }}>{d}</span></> }))} /></div></fieldset>
        <fieldset className="fs"><legend>Model</legend><div className="fb"><ModelPicker f={f} /></div></fieldset>
        <fieldset className="fs"><legend>Limits</legend><div className="fb" style={{ gap: 12 }}>
          {range('Testers', 1, 6, 1, input.testers, String(input.testers), (count) => edit({ count }))}
          {metered ? range('Budget', 1, 25, 1, input.budgetUsd, '$' + input.budgetUsd + '.00', (budget) => edit({ budget })) : range('Token limit', 1, 50, 1, f.mtok, f.mtok + 'M', (mtok) => edit({ mtok }))}
          {range('Time limit', 5, 60, 5, f.mins, f.mins + ' min', (mins) => edit({ mins }))}
        </div></fieldset>
      </div></div>
      <aside className="plan" aria-label="Launch plan" style={{ flex: '1 1 330px', minWidth: 0, borderLeft: '1px solid var(--line)', background: 'var(--side)', padding: '24px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <b style={{ fontWeight: 600 }}>What will run</b>
        <div>{testers.map((p) => <div key={p.name} style={{ padding: '9px 0', borderTop: '1px solid var(--line)', display: 'flex', gap: 10 }}><b style={{ fontWeight: 600, width: 44 }}>{p.name}</b><span style={{ flex: 1, color: 'var(--tx2)' }}>{p.role}</span><span className="m" style={{ color: 'var(--tx2)' }}>{size(p.w, p.h)}</span></div>)}</div>
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 12, color: 'var(--tx2)' }}>{planSummary(plan, model?.billing ?? null, model?.billingLabel ?? '', input.budgetUsd, f.mins, input.maxTokens)}</div>
        <div><span style={{ fontSize: 12, color: 'var(--tx3)' }}>Same run from a terminal</span><pre className="m" style={{ margin: '6px 0 0', background: 'var(--well)', borderRadius: 5, padding: '10px 12px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: 'var(--tx2)' }}>{plan?.command ?? planCommand(input, target, input.modelRef)}</pre></div>
        <span style={{ flex: 1 }} />
        {f.err && <div role="alert" style={{ color: 'var(--warn)', overflowWrap: 'anywhere' }}>{f.err}</div>}
        <button className="b p" type="submit" disabled={f.launching} style={{ height: 36, flex: 'none' }}>{f.launching ? 'Launching' : 'Launch ' + input.testers + (input.testers === 1 ? ' tester' : ' testers')}<span className="m" style={{ opacity: 0.7 }}>{mod}↵</span></button>
      </aside>
    </form>
  );
}
