import type { ExportFormat, Finding, ProbeEvent, ServerMessage, SessionSummary, Settings, Tester, Triage } from '@probe/contract';
import { client, messageOf, type ProbeClient, setClient } from '../api/client.ts';
import { bridge, copyText } from '../bridge.ts';
import { SEV_COLOR } from '../lib/format.ts';
import { bySeverity, filterFindings, isActive, isRunning, neighbour, nextBug, sessionClock, stepAt } from '../lib/select.ts';
import type { Action, ViewId } from '../lib/shortcuts.ts';
import { stepZoom, zoomAt } from '../lib/mapview.ts';
import { type DataState, applyToDetail, emptyData, reduce, toData } from './data.ts';
import { pause, player, seek, setEnd, togglePlay } from './player.ts';
import { createStore } from './store.ts';
import { toast, toggleRight, toggleSide, ui, type UiState } from './ui.ts';

export const data = createStore<DataState>(emptyData());
export const now = (): number => client().now();
export const fail = (e: unknown): void => toast(messageOf(e), undefined, 'var(--warn)');

// ---------- current selection ----------
export const curSession = (): SessionSummary | undefined => { const { sid } = ui.get(); return data.get().sessions.find((s) => s.id === sid); };
export const curTester = (): Tester | undefined => { const s = curSession(); return s?.testers[Math.min(ui.get().ti, s.testers.length - 1)]; };
const curDetail = () => { const { sid } = ui.get(); return sid ? data.get().details[sid] : undefined; };
const curEvents = (): ProbeEvent[] => { const t = curTester(); return (t && curDetail()?.events[t.id]) || []; };
export const endOf = (s: SessionSummary | undefined): number => Math.max(10_000, s ? sessionClock(s, now()) : 0);
setEnd(() => endOf(curSession()));

// ---------- engine connection ----------
let queue: ServerMessage[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
const loading = new Map<string, ServerMessage[]>();
const sessionOfFinding = new Map<string, string>();

/** Pushes are applied in batches: a burst of steps costs one render. */
function flush(): void {
  flushTimer = undefined;
  const batch = queue;
  queue = [];
  data.set((s) => batch.reduce(reduce, s));
  for (const m of batch) if (m.type === 'finding') { sessionOfFinding.set(m.finding.id, m.sessionId); if (m.isNew) announce(m.finding); }
  const { sid } = ui.get();
  if (sid && !data.get().sessions.some((s) => s.id === sid)) openFirst();
}
function receive(m: ServerMessage): void {
  if ('sessionId' in m) loading.get(m.sessionId)?.push(m);
  queue.push(m);
  flushTimer ??= setTimeout(flush, 40);
}
function announce(f: Finding): void {
  toast(f.severity + ' bug found: ' + f.title, { label: 'Review', run: () => void openFinding(f.id, f.sessionId) }, SEV_COLOR[f.severity], true);
  if (f.severity === 'Critical' && data.get().settings.notifyCritical && !document.hasFocus()) bridge?.notify({ title: 'Critical bug found', body: f.title, findingId: f.id });
}

async function refresh(): Promise<void> {
  try {
    const b = await client().call('app.bootstrap', {});
    data.set((s) => ({ phase: 'ready', connected: true, problem: '', projects: b.projects, sessions: b.sessions, settings: b.settings, storageBytes: b.storageBytes, details: pick(s.details, ui.get().sid) }));
    const { sid } = ui.get();
    if (!sid || !b.sessions.some((x) => x.id === sid)) openFirst(); else void loadDetail(sid, true);
    if (data.get().harnessState !== 'ready') void loadHarnesses();
    const next = waiting;
    waiting = null;
    next?.();
  } catch (e) {
    data.set((s) => (s.phase === 'ready' ? { connected: false } : { phase: 'failed', problem: messageOf(e) }));
  }
}
const pick = <T>(o: Record<string, T>, k: string | null): Record<string, T> => (k && o[k] ? { [k]: o[k] } : {});

let started = false;
function openFirst(): void {
  const { sessions } = data.get();
  const s = sessions.find(isActive) ?? sessions[0], first = !started;
  started = true;
  if (!s) { ui.set((u) => ({ sid: null, view: u.view === 'settings' ? 'settings' : 'new' })); return; }
  if (first && ui.get().view !== 'live') { ui.set({ sid: s.id }); return void loadDetail(s.id); }
  openSession(s.id);
}
export function boot(c: ProbeClient): void {
  setClient(c);
  c.connect({ message: receive, status: (s) => { if (s === 'open') void refresh(); else data.set({ connected: false }); } });
}
/** The shell can hand over a link or a notification click before the engine has answered: keep it until then. */
let waiting: (() => void) | null = null;
const whenReady = (fn: () => void): void => { if (data.get().phase === 'ready') fn(); else waiting = fn; };
export function bindShell(): void {
  bridge?.onOpenFinding((id) => whenReady(() => void openFinding(id)));
  bridge?.onDeepLink((url) => whenReady(() => void openLink(url)));
}
export async function loadDetail(id: string, again = false): Promise<void> {
  if (loading.has(id) || (data.get().details[id] && !again)) return;
  const during: ServerMessage[] = [];
  loading.set(id, during);
  data.set((s) => { const { [id]: _old, ...detailError } = s.detailError; return { detailError }; });
  try {
    const full = await client().call('session.get', { id });
    // Pushes that arrived while the answer was on its way are newer or equal: apply them on top.
    const d = during.reduce(applyToDetail, toData(full));
    for (const f of d.findings) sessionOfFinding.set(f.id, id);
    data.set((s) => ({ details: { ...s.details, [id]: d } }));
  } catch (e) {
    data.set((s) => ({ detailError: { ...s.detailError, [id]: messageOf(e) } }));
  } finally {
    loading.delete(id);
  }
}
export async function loadHarnesses(refreshAll = false): Promise<void> {
  data.set({ harnessState: 'loading' });
  try {
    const r = await client().call('harness.list', refreshAll ? { refresh: true } : {});
    data.set({ harnesses: r.harnesses, fixAgents: r.fixAgents, harnessState: 'ready', harnessProblem: '' });
  } catch (e) { data.set({ harnessState: 'failed', harnessProblem: messageOf(e) }); }
}

// ---------- navigation ----------
export function go(view: ViewId, more: Partial<UiState> = {}): void {
  pause();
  ui.set((s) => ({ view, pin: null, ...(s.narrow ? { narrowRight: false } : {}), ...more }));
}
export function selectSession(sid: string, view: ViewId, more: Partial<UiState> = {}): void {
  seek(0);
  go(view, { sid, ti: 0, mapView: null, node: null, journey: '', steer: '', ...more });
  void loadDetail(sid);
}
/** Live while it runs, findings afterwards. */
export function openSession(id: string): void {
  const s = data.get().sessions.find((x) => x.id === id);
  if (s) selectSession(id, isActive(s) ? 'live' : 'findings', { fsel: null, ff: 'open' });
}
/** Shows the bug itself, whichever filter it is under now. */
export async function openFinding(id: string, sid = sessionOfFinding.get(id)): Promise<void> {
  if (!sid) for (const s of data.get().sessions) { await loadDetail(s.id); if (sessionOfFinding.has(id)) { sid = s.id; break; } }
  if (!sid) { toast('That bug is no longer stored.'); return; }
  if (sid !== ui.get().sid) selectSession(sid, 'findings');
  await loadDetail(sid);
  const f = data.get().details[sid]?.findings.find((x) => x.id === id);
  go('findings', { fsel: id, ff: f?.triage ?? 'open' });
}
/** probe://<session>?t=<seconds> */
export async function openLink(url: string): Promise<void> {
  const m = /^probe:\/\/([^/?#]+)[^?]*(?:\?(.*))?$/i.exec(url);
  const s = data.get().sessions.find((x) => x.id.toLowerCase() === m?.[1]?.toLowerCase());
  if (!s) { toast('That recording is no longer stored.'); return; }
  const t = Number(new URLSearchParams(m?.[2] ?? '').get('t') ?? 0) * 1000;
  selectSession(s.id, 'replay');
  await loadDetail(s.id);
  const near = nextBug(data.get().details[s.id]?.findings ?? [], t - 1500);
  const ti = near && Math.abs(near.t - t) < 2000 ? s.testers.findIndex((x) => x.id === near.testerId) : 0;
  ui.set({ ti: Math.max(0, ti) });
  seek(t);
}

// ---------- running testers ----------
const run = (p: Promise<unknown>): void => { p.catch(fail); };
export function togglePauseAll(): void {
  const s = curSession();
  if (!s || !isActive(s)) return;
  run(client().call(isRunning(s) ? 'session.pause' : 'session.resume', { id: s.id }));
}
export function stopAll(): void {
  const s = curSession();
  if (s) client().call('session.stop', { id: s.id }).then(() => toast('Session stopped. The recording is saved on this computer.', { label: 'Review findings', run: () => { if (ui.get().sid !== s.id) selectSession(s.id, 'findings'); else go('findings'); } }), fail);
}
export function toggleTester(t: Tester): void { const s = curSession(); if (s) run(client().call(t.status === 'paused' ? 'session.resume' : 'session.pause', { id: s.id, testerId: t.id })); }
export function stopTester(t: Tester): void { const s = curSession(); if (s) run(client().call('session.stop', { id: s.id, testerId: t.id })); }
export async function steer(): Promise<void> {
  const s = curSession(), t = curTester(), text = ui.get().steer.trim();
  if (!s || !t || !text) return;
  ui.set({ steer: '', tl: 'all' });
  try {
    const note = await client().call('session.steer', { id: s.id, testerId: t.id, text });
    receive({ type: 'steer', sessionId: s.id, note });
    toast(t.name + ' will take this into account after the current step.');
  } catch (e) { ui.set((u) => ({ steer: u.steer || text })); fail(e); }
}

// ---------- replay ----------
export function stepBy(d: number): void {
  const E = curEvents();
  if (!E.length) return;
  const i = stepAt(E, player.get().rt);
  seek(E[Math.max(0, Math.min(E.length - 1, i + d))]!.t);
}
export function gotoNextBug(): void {
  const s = curSession(), f = nextBug(curDetail()?.findings ?? [], player.get().rt);
  if (!s || !f) { toast('No bugs in this recording yet.'); return; }
  seek(f.t);
  ui.set({ ti: Math.max(0, s.testers.findIndex((t) => t.id === f.testerId)) });
}
export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
export function watchFinding(f: Finding): void {
  const s = curSession();
  if (!s) return;
  go('replay', { ti: Math.max(0, s.testers.findIndex((t) => t.id === f.testerId)) });
  seek(f.t - 8000);
  player.set({ speed: 1 });
  if (!reducedMotion()) togglePlay();
}
export function openStep(testerId: string, t: number): void {
  const s = curSession();
  if (!s) return;
  go('replay', { ti: Math.max(0, s.testers.findIndex((x) => x.id === testerId)) });
  seek(t);
}

// ---------- findings ----------
export const shownFindings = (): Finding[] => filterFindings(bySeverity(curDetail()?.findings ?? []), ui.get().ff);
export const selectedFinding = (): Finding | undefined => { const l = shownFindings(); return l.find((f) => f.id === ui.get().fsel) ?? l[0]; };

const place = (f: Finding): void => receive({ type: 'finding', sessionId: f.sessionId, finding: f, isNew: false });
async function setTriage(f: Finding, triage: Triage): Promise<void> {
  data.set((s) => reduce(s, { type: 'finding', sessionId: f.sessionId, finding: { ...f, triage }, isNew: false }));
  try { place(await client().call('finding.triage', { id: f.id, triage })); } catch (e) { place(f); fail(e); }
}
export function mark(to: 'accepted' | 'dismissed'): void {
  const f = selectedFinding();
  if (!f) return;
  const triage: Triage = f.triage === to ? 'open' : to, next = neighbour(shownFindings(), f.id);
  void setTriage(f, triage);
  ui.set({ fsel: next ?? f.id });
  toast(triage === 'accepted' ? 'Accepted. It is ready to export or send to an agent.' : triage === 'dismissed' ? 'Dismissed. Testers will not report it again.' : 'Moved back to open.',
    { label: 'Undo', run: () => { const cur = data.get().details[f.sessionId]?.findings.find((x) => x.id === f.id) ?? f; void setTriage(cur, f.triage); if (ui.get().sid === f.sessionId) ui.set({ fsel: f.id, ff: f.triage }); } });
}
export function verifyAgain(f: Finding): void { client().call('finding.verify', { id: f.id }).then((r) => place(r), fail); }

export function openExport(ids: string[]): void {
  if (!ids.length) { toast('There are no bugs to export yet.'); return; }
  pause();
  ui.set({ dlg: { mode: 'export', ids, pick: 'Markdown', text: null } });
  pickExport('Markdown');
}
export const exportAll = (): void => openExport(bySeverity(curDetail()?.findings ?? []).filter((f) => f.triage !== 'dismissed').map((f) => f.id));
export function pickExport(format: ExportFormat): void {
  const d = ui.get().dlg;
  if (d?.mode !== 'export') return;
  ui.set({ dlg: { ...d, pick: format } });
  client().call('finding.export', { ids: d.ids, format }).then(({ text }) => ui.set((s) => (s.dlg?.mode === 'export' && s.dlg.pick === format ? { dlg: { ...s.dlg, text } } : {})), (e) => { ui.set({ dlg: null }); fail(e); });
}
export function openAgent(f: Finding): void {
  pause();
  const { fixAgents, settings } = data.get(), have = fixAgents.filter((a) => a.path);
  ui.set({ dlg: { mode: 'agent', ids: [f.id], pick: (have.find((a) => a.id === settings.fixAgent) ?? have[0])?.id ?? '', text: null } });
  client().call('finding.agentPrompt', { id: f.id }).then(({ text }) => ui.set((s) => (s.dlg?.mode === 'agent' && s.dlg.text === null ? { dlg: { ...s.dlg, text } } : {})), (e) => { ui.set({ dlg: null }); fail(e); });
}
export async function confirmDialog(field: HTMLTextAreaElement | null): Promise<void> {
  const d = ui.get().dlg;
  if (d?.mode === 'export') {
    const ok = await copyText(d.text ?? '', field);
    ui.set({ dlg: null });
    toast(ok ? 'Copied ' + d.pick + ' to the clipboard.' : 'The clipboard is blocked here. Select the text and copy it.');
  } else if (d?.mode === 'agent') {
    const agent = data.get().fixAgents.find((a) => a.id === d.pick);
    if (!agent) return;
    try {
      const f = await client().call('finding.send', { id: d.ids[0]!, agent: agent.id, prompt: d.text ?? '' });
      place(f);
      ui.set({ dlg: null, ff: 'accepted', fsel: f.id });
      toast('Sent to ' + agent.label + '. Verify the bug again when the fix lands.');
    } catch (e) { fail(e); }
  }
}

// ---------- settings ----------
export function setSettings(patch: Partial<Settings>): void {
  const before = data.get().settings;
  data.set({ settings: { ...before, ...patch } });
  client().call('settings.update', { patch }).then((settings) => data.set({ settings }), (e) => { data.set({ settings: before }); fail(e); });
}
export const switchTheme = (): void => setSettings({ theme: data.get().settings.theme === 'dark' ? 'light' : 'dark' });

// ---------- map ----------
let mapSize = { w: 0, h: 0 }, fitMap = (): void => {};
export const bindMap = (size: { w: number; h: number }, fit: () => void): void => { mapSize = size; fitMap = fit; };
export const zoomMap = (d: number): void => ui.set((s) => (s.mapView ? { mapView: zoomAt(s.mapView, stepZoom(s.mapView.k, d), mapSize.w / 2, mapSize.h / 2) } : {}));
const pan = (x: number, y: number): void => ui.set((s) => (s.mapView ? { mapView: { ...s.mapView, x: s.mapView.x + x, y: s.mapView.y + y } } : {}));

// ---------- keyboard ----------
export function perform(a: Action): boolean {
  const move = (d: number) => { const l = shownFindings(), f = selectedFinding(), n = l[(f ? l.indexOf(f) : -1) + d]; if (n) ui.set({ fsel: n.id }); };
  const has = !!curSession();
  switch (a) {
    case 'palette': ui.set({ pal: { q: '', i: 0 } }); return true;
    case 'escape': { const s = ui.get(); if (s.pal || s.dlg) { ui.set({ pal: null, dlg: null }); return true; } if (s.pin !== null) { ui.set({ pin: null }); return true; } return false; }
    case 'live': case 'replay': case 'findings': case 'map': if (has) go(a); return has;
    case 'new': case 'settings': go(a); return true;
    case 'sidebar': toggleSide(); return true;
    case 'dock': ui.set((s) => ({ dock: !s.dock })); return true;
    case 'panel': toggleRight(); return true;
    case 'grid': ui.set((s) => ({ grid: !s.grid, pin: null })); return true;
    case 'pauseAll': togglePauseAll(); return true;
    case 'nextTester': { const n = curSession()?.testers.length ?? 1; ui.set((s) => ({ ti: (Math.min(s.ti, n - 1) + 1) % n, pin: null })); return true; }
    case 'play': togglePlay(); return true;
    case 'prevStep': stepBy(-1); return true;
    case 'nextStep': stepBy(1); return true;
    case 'nextBug': gotoNextBug(); return true;
    case 'nextFinding': move(1); return true;
    case 'prevFinding': move(-1); return true;
    case 'accept': mark('accepted'); return true;
    case 'dismiss': mark('dismissed'); return true;
    case 'send': { const f = selectedFinding(); if (f) openAgent(f); return !!f; }
    case 'export': { const f = selectedFinding(); if (f) openExport([f.id]); return !!f; }
    case 'watch': { const f = selectedFinding(); if (f) watchFinding(f); return !!f; }
    case 'panLeft': pan(60, 0); return true;
    case 'panRight': pan(-60, 0); return true;
    case 'panUp': pan(0, 60); return true;
    case 'panDown': pan(0, -60); return true;
    case 'zoomIn': zoomMap(0.1); return true;
    case 'zoomOut': zoomMap(-0.1); return true;
    case 'zoomFit': fitMap(); return true;
    case 'launch': return false; // the form submits itself
  }
}
