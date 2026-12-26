import { createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { Billing, Box, ConsoleEntry, ExplorationMap, ExportFormat, Finding, FixAgentInfo, HarnessInfo, LaunchInput, ModelInfo, NetworkEntry, ProbeEvent, Project, RpcMethod, RpcMethods, ServerMessage, SessionDetail, SessionSummary, Settings, SteerNote, Strategy, Tester, TesterStatus, Triage, Usage, Verb } from '@probe/contract';
import { type Listener, type ProbeClient, RpcFailure } from '../api/client.ts';
import { bareUrl } from '../lib/format.ts';
import { planCommand, planTesters } from '../lib/plan.ts';
import { openLink } from '../state/actions.ts';
import { DEFAULT_SETTINGS } from '../state/data.ts';
import { EDGES, FINDINGS, HOST, JOURNEYS, NODES, PATHS, SCRIPTS, type Extra, type PageId, type PageState, type ScriptId } from './data.ts';
import { Skerry } from './Skerry.tsx';

/**
 * The prototype's scripted demo behind the same interface as the engine.
 * ?mock            plays by itself, one second per second (&speed=4 for faster)
 * &paused          only moves when window.probeMock.advance(seconds) is called
 * &late            starts from the later state used by the Replay, Findings and Map artboards
 * &theme=light     &state=empty|noharness|signedout|starting|lost|failed|zero|subscription|unverified  &passes=140
 */
interface Built { k: number; t: number; verb: string; target: string; detail: string; page: PageId; v: PageState; dt: string; net?: Extra['net']; con?: Extra['con']; f?: string }
interface MockTester { id: string; name: string; role: string; strategy: Strategy; script: ScriptId; idx: number; clock: number; w: number; h: number; model: string; status: TesterStatus; reason: string | null; notes: SteerNote[] }
const REVIEW = (testerId: string): SessionSummary['review'] => [
  { kind: 'cut-short', text: 'Wren was stopped by the time limit before finishing.', at: null },
  { kind: 'blocked', text: 'Wren could not use "Later sailings" on /timetable (3 tries). Last result: no response in 2 s.', at: { testerId, k: 3, t: 14_000 } },
  { kind: 'unopened', text: '2 known pages were never opened: /fares, /manage.', at: null },
];
interface MockSession { id: string; projectId: string; name: string; url: string; text: string; createdAt: number; endedAt: number | null; endReason: SessionSummary['endReason']; budget: number; mins: number; base: number; billing: Billing; model: string; modelRef: string; found: Finding[]; testers: MockTester[] }

const key = (page: PageId, v: PageState, w: number, h: number) => JSON.stringify([page, v, w, h]);

/** Lays every scripted page out once, hidden, to learn where the targets are. */
async function measure(want: Array<{ page: PageId; v: PageState; w: number; h: number; dt: string }>): Promise<Map<string, Box>> {
  await document.fonts.ready;
  const host = document.createElement('div'), out = new Map<string, Box>();
  host.className = 'pb';
  host.style.cssText = 'position:fixed;left:-20000px;top:0;visibility:hidden;font:13px/1.45 "IBM Plex Sans",sans-serif';
  document.body.append(host);
  const pages = new Map(want.map((x) => [key(x.page, x.v, x.w, x.h), x]));
  const root = createRoot(host);
  flushSync(() => root.render([...pages].map(([id, x]) => createElement('div', { key: id, 'data-page': id, style: { position: 'absolute', left: 0, top: 0, width: x.w, height: x.h } }, createElement(Skerry, x)))));
  for (const el of host.querySelectorAll<HTMLElement>('[data-page]')) {
    const o = el.getBoundingClientRect();
    for (const t of el.querySelectorAll<HTMLElement>('[data-t]')) {
      const r = t.getBoundingClientRect();
      if (r.width) out.set(el.dataset.page + '#' + t.dataset.t, { x: Math.round(r.left - o.left), y: Math.round(r.top - o.top), w: Math.round(r.width), h: Math.round(r.height) });
    }
  }
  root.unmount();
  host.remove();
  return out;
}

const model = (harness: 'opencode' | 'pi', providerId: string, modelId: string, label: string, billing: Billing, billingLabel: string, policy: ModelInfo['policy'] = 'ok', policyNote: string | null = null): ModelInfo => ({ ref: `${harness}:${providerId}/${modelId}`, harness, providerId, modelId, label, vision: true, billing, billingLabel, policy, policyNote });
function mockHarnesses(state: string): HarnessInfo[] {
  const key = 'Your API key, billed per use', router = Array.from({ length: 96 }, (_, i) => model('opencode', 'openrouter', 'model-' + (i + 1), ['Qwen', 'GLM', 'Kimi', 'DeepSeek', 'Mistral', 'Llama'][i % 6] + ' ' + (Math.floor(i / 6) + 1) + (i % 2 ? ' Vision' : ''), 'api', key));
  const opencode: ModelInfo[] = [
    model('opencode', 'anthropic', 'claude-sonnet-5-6', 'Claude Sonnet 5.6', 'api', 'Anthropic, your API key'),
    model('opencode', 'anthropic-login', 'claude-opus-5-6', 'Claude Opus 5.6', 'subscription', 'Claude subscription', 'blocked', 'Anthropic does not allow Claude subscriptions in other tools. Use an API key instead.'),
    model('opencode', 'opencode-go', 'glm-5', 'GLM 5', 'subscription', 'OpenCode Go subscription'), model('opencode', 'opencode-go', 'kimi-k3', 'Kimi K3', 'subscription', 'OpenCode Go subscription'),
    model('opencode', 'github-copilot', 'gpt-5.5', 'GPT-5.5', 'subscription', 'GitHub Copilot subscription', 'caution', 'GitHub may limit automated use of a Copilot plan.'),
    model('opencode', 'opencode', 'big-pickle', 'Big Pickle', 'free', 'Free', 'caution', 'Prompts sent to free models may be reviewed by the provider.'),
    model('opencode', 'custom', 'house-model', 'House Model', 'unknown', 'Billing unknown'), ...router,
  ];
  const pi = [model('pi', 'openai-codex', 'gpt-5.5', 'GPT-5.5', 'subscription', 'ChatGPT subscription'), model('pi', 'ollama', 'qwen3-vl', 'Qwen3 VL', 'local', 'Runs on this computer'), model('pi', 'zai', 'glm-5', 'GLM 5', 'subscription', 'Z.AI Coding Plan', 'blocked', 'Z.AI allows the Coding Plan only in the tools it lists.')];
  const gone = { path: null, version: null, status: 'not-found' as const, detail: 'Not found', models: [] };
  if (state === 'noharness' || state === 'empty') return [{ id: 'opencode', label: 'OpenCode', ...gone }, { id: 'pi', label: 'PI', ...gone }];
  if (state === 'signedout') return [{ id: 'opencode', label: 'OpenCode', path: '/opt/homebrew/bin/opencode', version: '2.6.7', status: 'signed-out', detail: 'Not signed in', models: [] }, { id: 'pi', label: 'PI', ...gone }];
  return [
    { id: 'opencode', label: 'OpenCode', path: '/opt/homebrew/bin/opencode', version: '2.6.7', status: 'ready', detail: 'Ready, ' + opencode.length + ' models', models: opencode },
    { id: 'pi', label: 'PI', path: '/usr/local/bin/pi', version: '1.11.0', status: 'ready', detail: 'Ready, ' + pi.length + ' models', models: pi },
  ];
}
const FIX: FixAgentInfo[] = [{ id: 'claude-code', label: 'Claude Code', path: '/usr/local/bin/claude' }, { id: 'codex', label: 'Codex CLI', path: '/usr/local/bin/codex' }];

export async function createMock(q: URLSearchParams): Promise<ProbeClient> {
  const state = q.get('state') ?? '', late = q.has('late'), passes = Number(q.get('passes') ?? 4), speed = Number(q.get('speed') ?? 1);
  const built: Partial<Record<ScriptId, Built[]>> = {};
  /** A script as steps, several passes long, with the page state carried forward. */
  const steps = (id: ScriptId): Built[] => (built[id] ??= (() => {
    const src = SCRIPTS[id], span = src.at(-1)![0] + 6, out: Built[] = [];
    for (let p = 0; p < passes; p++) { let v: PageState = {}; for (const s of src) { v = { ...v, ...s[5] }; out.push({ k: out.length, t: s[0] + p * span, verb: s[1], target: s[2], detail: s[3], page: s[4], v, dt: s[6], ...(s[7]?.net ? { net: s[7].net } : {}), ...(s[7]?.con ? { con: s[7].con } : {}), ...(s[7]?.f && p === 0 ? { f: s[7].f } : {}) }); } }
    return out;
  })());
  const sizes: Record<ScriptId, Array<[number, number]>> = { explore: [[1280, 800], [768, 1024], [390, 844]], edge: [[1280, 800], [768, 1024], [390, 844]], responsive: [[390, 844], [768, 1024], [1280, 800]] };
  const boxes = await measure([
    ...(Object.keys(SCRIPTS) as ScriptId[]).flatMap((id) => steps(id).slice(0, SCRIPTS[id].length).flatMap((e) => sizes[id].map(([w, h]) => ({ page: e.page, v: e.v, w, h, dt: e.dt })))),
    ...Object.values(FINDINGS).flatMap((F) => [[1280, 800], [768, 1024], [390, 844]].map(([w, h]) => ({ page: F.page, v: F.v, w: w!, h: h!, dt: F.dt }))),
  ]);
  const boxOf = (page: PageId, v: PageState, w: number, h: number, dt: string): Box | null => (dt ? boxes.get(key(page, v, w, h) + '#' + dt) ?? null : null);

  let vnow = Date.now(), listener: Listener | null = null, uid = 1;
  let settings: Settings = { ...DEFAULT_SETTINGS, theme: q.get('theme') === 'light' ? 'light' : 'dark', recordingsDir: '~/Probe/recordings', harness: 'opencode', modelRef: state === 'subscription' ? 'opencode:opencode-go/glm-5' : q.has('nodefault') ? null : 'opencode:anthropic/claude-sonnet-5-6' };
  const HOUR = 3_600_000;
  let projects: Project[] = state === 'empty' ? [] : [['skerry-web', HOST], ['skerry-admin', 'http://localhost:3100']].map(([name, url]) => ({ id: name!, name: name!, path: '~/code/' + name, startCommand: 'npm run dev', url: url!, kind: 'project', createdAt: vnow - 90 * HOUR }));
  const mk = (id: string, name: string, role: string, strategy: Strategy, script: ScriptId, idx: number, w: number, h: number, m: string, status: TesterStatus): MockTester => ({ id, name, role, strategy, script, idx: Math.min(idx, steps(script).length - 1), clock: idx < 0 ? 0 : steps(script)[Math.min(idx, steps(script).length - 1)]!.t + 1, w, h, model: m, status, reason: null, notes: [] });
  const ses = (id: string, name: string, budget: number, base: number, testers: MockTester[], ended: number | null): MockSession => ({ id, projectId: 'skerry-web', name, url: HOST, text: name, createdAt: vnow - (ended ?? 0) * HOUR - 200_000, endedAt: ended === null ? null : vnow - ended * HOUR, endReason: ended === null ? null : 'completed', budget, mins: 10, base, billing: state === 'subscription' ? 'subscription' : 'api', model: 'Claude Sonnet 5.6', modelRef: 'opencode:anthropic/claude-sonnet-5-6', found: [], testers });
  let sessions: MockSession[] = state === 'empty' ? [] : [
    ses('s1', 'Book a crossing end to end', 5, 0.31, [mk('s1-0', 'Wren', 'First-time visitor', 'exploratory', 'explore', passes > 4 ? 21 * passes : late ? 19 : 15, 1280, 800, 'Claude Sonnet 5.6', 'running'), mk('s1-1', 'Otis', 'Edge cases', 'edge-cases', 'edge', late ? 17 : 12, 1280, 800, 'Claude Opus 5.6', 'running'), mk('s1-2', 'Juno', 'Responsive', 'responsive', 'responsive', late ? 10 : 8, 390, 844, 'Claude Haiku 5.5', 'running')], null),
    ses('s2', 'Phone checkout', 2, 0.12, [mk('s2-0', 'Juno', 'Responsive', 'responsive', 'responsive', 14, 390, 844, 'Claude Haiku 5.5', 'done')], 3),
    ses('s3', 'Passenger and date limits', 3, 0.2, [mk('s3-0', 'Otis', 'Edge cases', 'edge-cases', 'edge', 18, 1280, 800, 'Claude Opus 5.6', 'done')], 26),
  ];
  if (state === 'zero') sessions = [ses('s1', 'Read the timetable', 5, 0.1, [mk('s1-0', 'Wren', 'First-time visitor', 'exploratory', 'explore', 6, 1280, 800, 'Claude Sonnet 5.6', 'done')], 1), ...sessions.slice(1)];
  if (state === 'failed') {
    const [a, b, c] = sessions[0]!.testers as [MockTester, MockTester, MockTester];
    a.status = 'failed'; a.reason = 'Usage limit reached. Resets at 14:00.';
    b.status = 'running'; c.status = 'queued'; c.idx = -1; c.clock = 0;
    sessions[0]!.testers.push({ ...mk('s1-3', 'Pike', 'First-time visitor', 'exploratory', 'explore', 0, 768, 1024, 'Claude Sonnet 5.6', 'failed'), idx: -1, clock: 0, reason: 'http://localhost:3000 did not answer. Start the app, then launch again.' });
  }
  const shot = (page: PageId, v: PageState, w: number, h: number) => key(page, v, w, h);
  const PAGE_NODE: Record<PageId, string> = { home: 'home', sailings: 'sailings', passengers: 'passengers', vehicle: 'vehicle', payment: 'payment', confirm: 'confirm', manage: 'manage', blank: 'lost' };
  const fid = (s: MockSession, f: string) => s.id + '-' + f;
  const TOOL: Record<string, string> = { open: 'navigate', click: 'click', tap: 'tap', 'double-click': 'click', type: 'type', select: 'select_option', press: 'press_key', observe: 'read_page', 'wait for': 'wait_for', 'scroll to': 'scroll_into_view' };

  function toEvent(s: MockSession, t: MockTester, e: Built): ProbeEvent {
    const url = s.url + PATHS[e.page], obs = e.verb === 'observe', mine = s.found.find((f) => f.id === fid(s, e.f ?? '') && f.testerId === t.id && f.k === e.k);
    const input = obs ? { mode: 'accessibility_tree' } : e.verb === 'open' ? { url: s.url + e.target } : e.verb === 'press' ? { key: e.target } : { target: e.target, ...(e.detail && (e.verb === 'type' || e.verb === 'select') ? { value: e.detail } : {}), ...(e.verb === 'double-click' ? { click_count: 2, delay_ms: 80 } : {}) };
    const result = { ok: e.f !== 'F3', url, ...(e.net ? { requests: [e.net[0] + ' ' + e.net[1] + ' ' + e.net[2]] } : {}), ...(e.con && e.con[0] !== 'info' ? { console: e.con[1] } : {}) };
    return { id: t.id + '-' + e.k, testerId: t.id, k: e.k, t: e.t * 1000, kind: obs ? 'obs' : 'act', verb: e.verb as Verb, target: e.target, detail: e.detail, ok: e.f !== 'F3', url, path: PATHS[e.page], box: boxOf(e.page, e.v, t.w, t.h, e.dt), pointer: null, screenshot: shot(e.page, e.v, t.w, t.h), tool: { name: 'browser.' + TOOL[e.verb], input, result, durationMs: 180 }, findingId: mine?.id ?? null, mapNodeId: PAGE_NODE[e.page] };
  }
  const toConsole = (t: MockTester, e: Built): ConsoleEntry | null => (e.con ? { id: t.id + '-c' + e.k, testerId: t.id, k: e.k, t: e.t * 1000, level: e.con[0], message: e.con[1], source: e.con[2] } : null);
  const toNetwork = (s: MockSession, t: MockTester, e: Built): NetworkEntry | null => (e.net ? { id: t.id + '-n' + e.k, testerId: t.id, k: e.k, t: e.t * 1000, method: e.net[0], path: e.net[1], url: s.url + e.net[1], status: e.net[2], type: e.net[3], durationMs: e.net[4] } : null);
  function report(s: MockSession, t: MockTester, e: Built): Finding | null {
    if (!e.f || s.found.some((f) => f.label === e.f)) return null;
    const F = FINDINGS[e.f]!, w = F.w ?? t.w, h = F.h ?? t.h, failed = state === 'unverified';
    const f: Finding = {
      id: fid(s, e.f), label: e.f, sessionId: s.id, testerId: t.id, testerName: t.name, eventId: t.id + '-' + e.k, k: e.k, t: e.t * 1000, title: F.title, severity: F.sev, verification: failed ? 'Not verified' : F.ver, replays: { reproduced: F.ver === 'Verified' ? 3 : 1, completed: F.ver === 'Verified' ? 3 : 1, planned: 3 }, runsText: failed ? '1 of 3 replays' : F.runs,
      triage: 'open', sentHistory: [], path: F.path, note: F.note, expected: F.exp, actual: F.act, steps: F.steps, evidence: F.ev, where: F.where, viewport: { w, h }, screenshot: shot(F.page, F.v, w, h), box: boxOf(F.page, F.v, w, h, F.dt),
      repro: { actions: [{ do: 'goto', path: F.path }], checks: [{ type: 'textVisible', text: F.note }] }, verificationNote: failed ? 'Two of three replays ended on the vehicle step without the bug. It may depend on timing.' : null, mapNodeId: PAGE_NODE[F.page], createdAt: vnow + uid++,
    };
    s.found.push(f);
    return f;
  }
  // Findings the opening state already contains.
  for (const s of sessions) for (const t of s.testers) for (const e of steps(t.script).slice(0, t.idx + 1)) report(s, t, e);

  const phrase = (e: Built) => (e.verb === 'observe' ? 'Reading the page' : e.verb[0]!.toUpperCase() + e.verb.slice(1) + ' ' + e.target);
  const toTester = (s: MockSession, t: MockTester, index: number): Tester => {
    const cost = s.base / s.testers.length + Math.max(0, t.idx) * 0.013, e = steps(t.script)[t.idx];
    const usage: Usage = { inputTokens: 21_000 + Math.max(0, t.idx) * 2300, outputTokens: 900 + Math.max(0, t.idx) * 140, cacheReadTokens: 0, costUsd: cost };
    return { id: t.id, index, name: t.name, role: t.role, strategy: t.strategy, viewport: t.w < 600 ? 'phone' : t.w < 900 ? 'tablet' : 'desktop', w: t.w, h: t.h, modelLabel: t.model, status: t.status, statusReason: t.reason, clockMs: t.clock * 1000, clockAt: vnow, now: e ? phrase(e) : '', usage, hasFrames: false };
  };
  const summary = (s: MockSession, withTicks = true): SessionSummary => ({
    id: s.id, projectId: s.projectId, projectName: projects.find((p) => p.id === s.projectId)?.name ?? s.projectId, name: s.name, targetUrl: s.url, instructions: s.text, createdAt: s.createdAt, endedAt: s.endedAt, endReason: s.endReason, ...(state === 'zero' && s.endedAt ? { review: REVIEW(s.testers[0]!.id) } : {}), modelRef: s.modelRef, modelLabel: s.model, billing: s.billing, budgetUsd: s.budget, maxMinutes: s.mins, strategies: [...new Set(s.testers.map((t) => t.strategy))], viewports: [...new Set(s.testers.map((t, i) => toTester(s, t, i).viewport))],
    testers: s.testers.map((t, i) => toTester(s, t, i)), bugCount: s.found.filter((f) => f.triage !== 'dismissed').length,
    ...(withTicks ? { ticks: s.testers.flatMap((t) => steps(t.script).slice(0, t.idx + 1).map((e) => { const f = s.found.find((x) => x.testerId === t.id && x.k === e.k); return { testerId: t.id, t: e.t * 1000, kind: e.verb === 'observe' ? 'obs' as const : 'act' as const, ...(f ? { severity: f.severity } : {}) }; })) } : {}),
  });
  function mapOf(s: MockSession): ExplorationMap {
    const seen = s.testers.flatMap((t) => steps(t.script).slice(0, t.idx + 1)), found = (f: string) => s.found.some((x) => x.label === f);
    const nodes = NODES.map((n) => {
      const hit = n.f ? found(n.f) : n.test ? seen.some((e) => n.test!(e)) : seen.some((e) => PAGE_NODE[e.page] === n.id);
      return { id: n.id, kind: n.state ? 'state' as const : 'page' as const, name: n.n, path: n.p, status: hit ? (n.f ? 'failed' as const : 'tested' as const) : 'unexplored' as const, description: n.desc ?? '', findingIds: (n.f ? [n.f] : n.bugs ?? []).filter(found).map((f) => fid(s, f)), x: n.x, y: n.y };
    });
    const pages = nodes.filter((n) => n.kind === 'page');
    return { nodes, edges: EDGES.map(([from, to]) => ({ from, to, kind: NODES.find((n) => n.id === to)?.state ? 'action' : 'link' })), journeys: Object.entries(JOURNEYS).map(([name, nodeIds]) => ({ name, nodeIds })), coverage: { pagesTested: pages.filter((n) => n.status === 'tested').length, pagesKnown: pages.length } };
  }
  const detail = (s: MockSession): SessionDetail => {
    const each = <T,>(fn: (t: MockTester, e: Built) => T | null): T[] => s.testers.flatMap((t) => steps(t.script).slice(0, t.idx + 1).flatMap((e) => fn(t, e) ?? []));
    return { ...summary(s), events: each((t, e) => toEvent(s, t, e)), console: each(toConsole), network: each((t, e) => toNetwork(s, t, e)), steers: s.testers.flatMap((t) => t.notes), findings: s.found.map((f) => ({ ...f })), map: mapOf(s) };
  };

  const push = (m: ServerMessage) => listener?.message(m);
  const touch = (s: MockSession) => push({ type: 'session', session: summary(s, false) });
  function tick(): void {
    vnow += 1000;
    for (const s of sessions) {
      if (!s.testers.some((t) => t.status === 'running')) continue;
      let moved = false;
      for (const t of s.testers) {
        if (t.status !== 'running') continue;
        const next = steps(t.script)[t.idx + 1];
        if (!next) { t.status = 'done'; moved = true; continue; }
        t.clock++;
        if (t.clock < next.t) continue;
        t.idx++;
        moved = true;
        const f = report(s, t, next), c = toConsole(t, next), n = toNetwork(s, t, next);
        push({ type: 'event', sessionId: s.id, event: toEvent(s, t, next) });
        if (c) push({ type: 'console', sessionId: s.id, entry: c });
        if (n) push({ type: 'network', sessionId: s.id, entry: n });
        if (f) push({ type: 'finding', sessionId: s.id, finding: { ...f }, isNew: true });
        for (const note of t.notes) if (note.status === 'queued') { note.status = 'applied'; push({ type: 'steer', sessionId: s.id, note: { ...note } }); }
      }
      if (moved) push({ type: 'map', sessionId: s.id, map: mapOf(s) });
      if (!s.testers.some((t) => t.status === 'running' || t.status === 'paused' || t.status === 'queued')) { s.endedAt = vnow; s.endReason = 'completed'; moved = true; }
      if (moved) touch(s);
    }
  }
  let timer: ReturnType<typeof setInterval> | undefined;
  const control = {
    advance: (seconds: number) => { for (let i = 0; i < seconds; i++) tick(); },
    play: () => { timer ??= setInterval(tick, 1000 / speed); },
    pause: () => { clearInterval(timer); timer = undefined; },
    lose: () => listener?.status('lost'), restore: () => listener?.status('open'),
    open: openLink,
  };
  (window as unknown as { probeMock: typeof control }).probeMock = control;
  if (!q.has('paused')) control.play();

  const find = (id: string): MockSession => { const s = sessions.find((x) => x.id === id); if (!s) throw new RpcFailure('not-found', 'This session is no longer stored.'); return s; };
  const bug = (id: string): [MockSession, Finding] => { for (const s of sessions) { const f = s.found.find((x) => x.id === id); if (f) return [s, f]; } throw new RpcFailure('not-found', 'This bug is no longer stored.'); };
  const status = (id: string, testerId: string | undefined, fn: (t: MockTester) => void): null => { const s = find(id); for (const t of s.testers) if (!testerId || t.id === testerId) fn(t); if (!s.testers.some((t) => t.status === 'running' || t.status === 'paused')) { s.endedAt ??= vnow; s.endReason ??= 'user-stopped'; } touch(s); return null; };
  const md = (id: string): string => { const [s, f] = bug(id); return `## ${f.title}\n\nSeverity: ${f.severity}\nStatus: ${f.verification} (${f.runsText})\nWhere: ${f.path}\n\n### Steps\n${f.steps.map((x, i) => i + 1 + '. ' + x).join('\n')}\n\n### Expected\n${f.expected}\n\n### Actual\n${f.actual}\n\n### Evidence\n${f.evidence.map((x) => '- `' + x + '`').join('\n')}\n\nRecording: probe://${s.id}?t=${Math.round(f.t / 1000)}`; };
  const exportText = (ids: string[], format: ExportFormat): string => {
    if (format === 'JSON') return JSON.stringify(ids.map((id) => { const f = bug(id)[1]; return { title: f.title, severity: f.severity, status: f.verification, path: f.path, expected: f.expected, actual: f.actual, steps: f.steps, evidence: f.evidence, source: f.where }; }), null, 2);
    if (format === 'Playwright stub') return ids.map((id) => { const [s, f] = bug(id); return `test(${JSON.stringify(f.title)}, async ({ page }) => {\n  await page.goto(${JSON.stringify(s.url + f.path)});\n${f.steps.map((x) => '  // ' + x).join('\n')}\n  // Expect: ${f.expected}\n});`; }).join('\n\n');
    return ids.map(md).join('\n\n---\n\n');
  };
  const harnesses = mockHarnesses(state), agents = state === 'empty' || state === 'noharness' ? [] : FIX;
  const billing = (ref: string) => harnesses.flatMap((h) => h.models).find((m) => m.ref === ref);
  const targetOf = (i: LaunchInput) => (i.target.mode === 'project' ? projects.find((p) => p.id === (i.target as { projectId: string }).projectId)?.url ?? HOST : i.target.url);
  const update = (id: string, patch: Partial<Finding>): Finding => { const [s, f] = bug(id); Object.assign(f, patch); push({ type: 'finding', sessionId: s.id, finding: { ...f }, isNew: false }); touch(s); return { ...f }; };

  const rpc: { [M in RpcMethod]: (p: RpcMethods[M]['params']) => RpcMethods[M]['result'] } = {
    'app.bootstrap': () => ({ version: '0.1.0', projects, sessions: sessions.map((s) => summary(s)), settings, storageBytes: 4.2 * 1024 ** 3 }),
    'harness.list': () => ({ harnesses, fixAgents: agents }),
    'project.create': (p) => { const n: Project = { id: 'p' + uid++, kind: 'project', createdAt: vnow, ...p }; projects = [...projects, n]; push({ type: 'projects', projects }); return n; },
    'project.update': ({ id, patch }) => { projects = projects.map((p) => (p.id === id ? { ...p, ...patch } : p)); push({ type: 'projects', projects }); return projects.find((p) => p.id === id)!; },
    'project.remove': ({ id }) => { projects = projects.filter((p) => p.id !== id); for (const s of sessions.filter((x) => x.projectId === id)) push({ type: 'session.removed', id: s.id }); sessions = sessions.filter((s) => s.projectId !== id); push({ type: 'projects', projects }); return null; },
    'session.plan': (i) => { const m = billing(i.modelRef), t = i.target; return { testers: planTesters(i.strategies, i.viewports, i.testers), estimateUsd: m?.billing === 'api' ? Math.min(i.budgetUsd, i.testers * i.maxMinutes * 0.11) : null, command: planCommand(i, t.mode === 'project' ? projects.find((p) => p.id === t.projectId)?.name ?? '' : t.url, m?.ref ?? i.modelRef) }; },
    'session.launch': (i) => {
      const url = targetOf(i), m = billing(i.modelRef), t = i.target;
      if (settings.localOnly && !/^https?:\/\/(localhost|127\.|10\.|192\.168\.|[\w-]+\.local)/.test(url)) throw new RpcFailure('not-local', bareUrl(url) + ' is not a local address. Turn off “Local addresses only” in Settings to test it.');
      let project = t.mode === 'project' ? projects.find((p) => p.id === t.projectId)! : projects.find((p) => p.name === (t.mode === 'create' ? t.name : bareUrl(url)));
      if (!project) { project = { id: 'p' + uid++, name: t.mode === 'create' ? t.name : bareUrl(url), path: t.mode === 'create' ? t.path : null, startCommand: t.mode === 'create' ? t.startCommand : null, url, kind: t.mode === 'create' ? 'project' : 'url', createdAt: vnow }; projects = [...projects, project]; push({ type: 'projects', projects }); }
      const id = 'n' + uid++, script = { exploratory: 'explore', functional: 'explore', 'edge-cases': 'edge', responsive: 'responsive' } as const;
      const s: MockSession = { id, projectId: project.id, name: i.instructions.trim().split(/[.,\n]/)[0]!.slice(0, 80), url, text: i.instructions, createdAt: vnow, endedAt: null, endReason: null, budget: i.budgetUsd, mins: i.maxMinutes, base: 0, billing: m?.billing ?? 'unknown', model: m?.label ?? '', modelRef: i.modelRef, found: [], testers: planTesters(i.strategies, i.viewports, i.testers).map((p, n) => ({ ...mk(id + '-' + n, p.name, p.role, p.strategy, script[p.strategy], 0, p.w, p.h, m?.label ?? '', 'running'), clock: 0 })) };
      sessions = [s, ...sessions];
      push({ type: 'session', session: summary(s) });
      control.play();
      return summary(s);
    },
    'session.get': ({ id }) => detail(find(id)),
    'session.frames': () => ({ file: null, frames: [] }),
    'session.remove': ({ id }) => { sessions = sessions.filter((s) => s.id !== id); push({ type: 'session.removed', id }); return null; },
    'session.pause': ({ id, testerId }) => status(id, testerId, (t) => { if (t.status === 'running') t.status = 'paused'; }),
    'session.resume': ({ id, testerId }) => status(id, testerId, (t) => { if (t.status === 'paused') t.status = 'running'; }),
    'session.stop': ({ id, testerId }) => status(id, testerId, (t) => { if (t.status === 'running' || t.status === 'paused' || t.status === 'queued') t.status = 'stopped'; }),
    'session.steer': ({ id, testerId, text }) => { const t = find(id).testers.find((x) => x.id === testerId)!, n: SteerNote = { id: 'note' + uid++, testerId, k: t.idx, t: t.clock * 1000, text, status: 'queued' }; t.notes.push(n); return { ...n }; },
    'finding.triage': ({ id, triage }: { id: string; triage: Triage }) => update(id, { triage }),
    'finding.verify': ({ id }) => { setTimeout(() => update(id, { verification: 'Verified', runsText: '3 of 3 replays', verificationNote: null }), 2500); return update(id, { verification: 'Verifying', runsText: '0 of 3 replays' }); },
    'finding.export': ({ ids, format }) => ({ text: exportText(ids, format) }),
    'finding.agentPrompt': ({ id }) => { const [s, f] = bug(id); return { text: `Fix this bug in ${projects.find((p) => p.id === s.projectId)?.name}.${f.where ? ' Start in ' + f.where + '.' : ''}\nAdd a regression test, then run \`probe verify ${f.label}\` to replay it.\n\n${md(id)}` }; },
    'finding.send': ({ id, agent }) => update(id, { triage: 'accepted', sentHistory: [...bug(id)[1].sentHistory, { agent, at: vnow }] }),
    'storage.stats': () => ({ recordingsDir: settings.recordingsDir, bytes: 4.2 * 1024 ** 3 }),
    'settings.update': ({ patch }) => { settings = { ...settings, ...patch }; return settings; },
  };

  const pictures = new Map<string, ReactNode>();
  return {
    async call(method, params) {
      await new Promise((r) => setTimeout(r, 0));
      if (state === 'starting') return new Promise(() => {});
      // Copies, as over the wire.
      return structuredClone(rpc[method](params as never)) as never;
    },
    connect(l) { listener = l; setTimeout(() => { l.status('open'); if (state === 'lost') setTimeout(() => l.status('lost'), 300); }, 0); },
    now: () => vnow,
    artifactUrl: () => '',
    readRange: () => Promise.reject(new RpcFailure('mock', 'The mock has no recorded frames.')),
    watchTester: () => () => {},
    picture(file) {
      let p = pictures.get(file);
      if (!p) { const [page, v, w, h] = JSON.parse(file) as [PageId, PageState, number, number]; p = createElement(Skerry, { page, v, w, h }); pictures.set(file, p); }
      return p;
    },
    draft: { text: 'Book a ferry crossing the way a first-time visitor would, from search to confirmation. Then try to break the passenger, date and vehicle limits, and check the whole flow on a phone.' },
  };
}
