import type { ConsoleEntry, ExplorationMap, Finding, FixAgentInfo, HarnessInfo, NetworkEntry, ProbeEvent, Project, ServerMessage, SessionDetail, SessionSummary, Settings, SteerNote } from '@probe/contract';

/** One session's recording, kept per tester so that a push touches one lane. */
export interface SessionData {
  events: Record<string, ProbeEvent[]>;
  console: Record<string, ConsoleEntry[]>;
  network: Record<string, NetworkEntry[]>;
  steers: SteerNote[];
  findings: Finding[];
  map: ExplorationMap;
}
export interface DataState {
  phase: 'starting' | 'ready' | 'absent' | 'failed';
  connected: boolean;
  problem: string;
  projects: Project[];
  sessions: SessionSummary[];
  details: Record<string, SessionData>;
  /** Why a session could not be loaded. */
  detailError: Record<string, string>;
  settings: Settings;
  storageBytes: number;
  harnesses: HarnessInfo[];
  fixAgents: FixAgentInfo[];
  harnessState: 'loading' | 'ready' | 'failed';
  harnessProblem: string;
}
export const DEFAULT_SETTINGS: Settings = {
  harness: null, modelRef: null, fixAgent: 'claude-code', testers: 3, budgetUsd: 5, verifyReplays: 3, localOnly: true, notifyCritical: true,
  recordingsDir: '', keepRecordings: '30 days', recordVideo: true, saveBodies: true, maskSecrets: true, theme: 'dark', harnessPaths: {},
};
export const emptyData = (): DataState => ({
  phase: 'starting', connected: false, problem: '', projects: [], sessions: [], details: {}, detailError: {}, settings: DEFAULT_SETTINGS, storageBytes: 0,
  harnesses: [], fixAgents: [], harnessState: 'loading', harnessProblem: '',
});

const groupBy = <T extends { testerId: string }>(list: readonly T[], order: (a: T, b: T) => number): Record<string, T[]> => {
  const out: Record<string, T[]> = {};
  for (const x of list) (out[x.testerId] ??= []).push(x);
  for (const l of Object.values(out)) l.sort(order);
  return out;
};
export function toData(d: SessionDetail): SessionData {
  return {
    events: groupBy(d.events, (a, b) => a.k - b.k), console: groupBy(d.console, (a, b) => a.t - b.t), network: groupBy(d.network, (a, b) => a.t - b.t),
    steers: d.steers, findings: d.findings, map: d.map,
  };
}

/** Insert in order, or replace by id. New entries nearly always belong at the end. */
export function upsert<T extends { id: string }>(list: readonly T[], x: T, before: (a: T, b: T) => boolean): T[] {
  const last = list.length - 1;
  for (let i = last; i >= Math.max(0, last - 200); i--) if (list[i]!.id === x.id) { const out = list.slice(); out[i] = x; return out; }
  const at = last > 200 ? list.findIndex((y) => y.id === x.id) : -1;
  if (at >= 0) { const out = list.slice(); out[at] = x; return out; }
  let i = list.length;
  while (i > 0 && before(x, list[i - 1]!)) i--;
  return i === list.length ? [...list, x] : [...list.slice(0, i), x, ...list.slice(i)];
}
const lane = <T extends { id: string; testerId: string }>(all: Record<string, T[]>, x: T, before: (a: T, b: T) => boolean) => ({ ...all, [x.testerId]: upsert(all[x.testerId] ?? [], x, before) });

export function applyToDetail(d: SessionData, m: ServerMessage): SessionData {
  switch (m.type) {
    case 'event': return { ...d, events: lane(d.events, m.event, (a, b) => a.k < b.k) };
    case 'console': return { ...d, console: lane(d.console, m.entry, (a, b) => a.t < b.t) };
    case 'network': return { ...d, network: lane(d.network, m.entry, (a, b) => a.t < b.t) };
    case 'steer': return { ...d, steers: upsert(d.steers, m.note, () => false) };
    case 'finding': return { ...d, findings: upsert(d.findings, m.finding, () => false) };
    case 'map': return { ...d, map: m.map };
    default: return d;
  }
}

type SummaryTicks = NonNullable<SessionSummary['ticks']>;
function applyToTicks(ticks: SummaryTicks, m: ServerMessage): SummaryTicks {
  if (m.type === 'event') {
    const e = m.event;
    for (let i = ticks.length - 1; i >= Math.max(0, ticks.length - 40); i--) if (ticks[i]!.testerId === e.testerId && ticks[i]!.t === e.t) return ticks;
    return [...ticks, { testerId: e.testerId, t: e.t, kind: e.kind }];
  }
  if (m.type === 'finding') {
    const f = m.finding;
    let at = -1, gap = Infinity;
    ticks.forEach((k, i) => { const d = Math.abs(k.t - f.t); if (k.testerId === f.testerId && d < gap) { gap = d; at = i; } });
    if (at < 0 || gap > 2000 || ticks[at]!.severity === f.severity) return ticks;
    return ticks.map((k, i) => (i === at ? { ...k, severity: f.severity } : k));
  }
  return ticks;
}

/** One pushed message. Pure, so that reconnect and ordering can be tested. */
export function reduce(s: DataState, m: ServerMessage): DataState {
  switch (m.type) {
    case 'settings': return { ...s, settings: m.settings };
    case 'projects': return { ...s, projects: m.projects };
    case 'session.removed': {
      const { [m.id]: _gone, ...details } = s.details;
      return { ...s, details, sessions: s.sessions.filter((x) => x.id !== m.id) };
    }
    case 'session': {
      const at = s.sessions.findIndex((x) => x.id === m.session.id);
      if (at < 0) return { ...s, sessions: [{ ...m.session, ticks: m.session.ticks ?? [] }, ...s.sessions] };
      const sessions = s.sessions.slice();
      sessions[at] = { ...m.session, ticks: m.session.ticks ?? s.sessions[at]!.ticks ?? [] };
      return { ...s, sessions };
    }
    default: {
      const detail = s.details[m.sessionId];
      const details = detail ? { ...s.details, [m.sessionId]: applyToDetail(detail, m) } : s.details;
      if (m.type !== 'event' && m.type !== 'finding') return { ...s, details };
      const sessions = s.sessions.map((x) => { if (x.id !== m.sessionId) return x; const old = x.ticks ?? [], ticks = applyToTicks(old, m), bugCount = m.type === 'finding' && detail ? details[x.id]!.findings.filter((f) => f.triage !== 'dismissed').length : x.bugCount; return ticks === old && bugCount === x.bugCount ? x : { ...x, ticks, bugCount }; });
      return { ...s, details, sessions };
    }
  }
}
