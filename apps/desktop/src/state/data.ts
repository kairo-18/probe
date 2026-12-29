import type {
  ConsoleEntry,
  ExplorationMap,
  Finding,
  FixAgentInfo,
  HarnessInfo,
  NetworkEntry,
  ProbeEvent,
  Project,
  ProjectBug,
  ServerMessage,
  SessionDetail,
  SessionSummary,
  Settings,
  StartedAction,
  SteerNote,
} from '@probe/contract';

/** One session's recording, kept per tester so that a push touches one lane. */
export interface SessionData {
  events: Record<string, ProbeEvent[]>;
  console: Record<string, ConsoleEntry[]>;
  network: Record<string, NetworkEntry[]>;
  steers: SteerNote[];
  findings: Finding[];
  map: ExplorationMap;
}

/** What a project's runs add up to. */
export interface ProjectOverview {
  bugs: ProjectBug[];
  /** Findings saved as regression checks. */
  checks: Finding[];
}

export interface DataState {
  phase: 'starting' | 'ready' | 'absent' | 'failed';
  connected: boolean;
  problem: string;
  projects: Project[];
  sessions: SessionSummary[];
  details: Record<string, SessionData>;
  /** The latest action of each tester, known before the page shows its effect. */
  startedActions: Record<string, StartedAction>;
  /** Why a session could not be loaded. */
  detailError: Record<string, string>;
  /** By project. Absent until it is loaded. */
  overviews: Record<string, ProjectOverview>;
  settings: Settings;
  storageBytes: number;
  harnesses: HarnessInfo[];
  fixAgents: FixAgentInfo[];
  harnessState: 'loading' | 'ready' | 'failed';
  harnessProblem: string;
  /** The engine offers Android testing, an internal preview. */
  androidEnabled: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  harness: null,
  modelRef: null,
  fixAgent: 'claude-code',
  testers: 3,
  budgetUsd: 5,
  verifyReplays: 3,
  localOnly: true,
  notifyCritical: true,
  recordingsDir: '',
  keepRecordings: '30 days',
  recordVideo: true,
  saveBodies: true,
  maskSecrets: true,
  theme: 'dark',
  harnessPaths: {},
};

export const emptyData = (): DataState => ({
  phase: 'starting',
  connected: false,
  problem: '',
  projects: [],
  sessions: [],
  details: {},
  startedActions: {},
  detailError: {},
  overviews: {},
  settings: DEFAULT_SETTINGS,
  storageBytes: 0,
  harnesses: [],
  fixAgents: [],
  harnessState: 'loading',
  harnessProblem: '',
  androidEnabled: false,
});

type Comparator<T> = (a: T, b: T) => number;
const byStep: Comparator<{ k: number }> = (a, b) => a.k - b.k;
const byTime: Comparator<{ t: number }> = (a, b) => a.t - b.t;
/** Keeps the order of arrival. */
const unordered: Comparator<unknown> = () => 0;

function groupByTester<T extends { testerId: string }>(entries: readonly T[], order: Comparator<T>) {
  const groups: Record<string, T[]> = {};
  for (const entry of entries) (groups[entry.testerId] ??= []).push(entry);
  for (const group of Object.values(groups)) group.sort(order);
  return groups;
}

export function toSessionData({ events, console, network, steers, findings, map }: SessionDetail): SessionData {
  return {
    events: groupByTester(events, byStep),
    console: groupByTester(console, byTime),
    network: groupByTester(network, byTime),
    steers,
    findings,
    map,
  };
}

/** Insert in order, or replace by id. New entries nearly always belong at the end. */
export function upsert<T extends { id: string }>(list: readonly T[], entry: T, order: Comparator<T>): T[] {
  const existing = list.findLastIndex((candidate) => candidate.id === entry.id);
  if (existing >= 0) return list.with(existing, entry);
  let position = list.length;
  while (position > 0 && order(entry, list[position - 1]!) < 0) position--;
  return list.toSpliced(position, 0, entry);
}

function upsertForTester<T extends { id: string; testerId: string }>(
  groups: Record<string, T[]>,
  entry: T,
  order: Comparator<T>,
): Record<string, T[]> {
  return { ...groups, [entry.testerId]: upsert(groups[entry.testerId] ?? [], entry, order) };
}

export function applyToDetail(detail: SessionData, message: ServerMessage): SessionData {
  switch (message.type) {
    case 'event':
      return { ...detail, events: upsertForTester(detail.events, message.event, byStep) };
    case 'console':
      return { ...detail, console: upsertForTester(detail.console, message.entry, byTime) };
    case 'network':
      return { ...detail, network: upsertForTester(detail.network, message.entry, byTime) };
    case 'steer':
      return { ...detail, steers: upsert(detail.steers, message.note, unordered) };
    case 'finding':
      return { ...detail, findings: upsert(detail.findings, message.finding, unordered) };
    case 'map':
      return { ...detail, map: message.map };
    default:
      return detail;
  }
}

type SummaryTicks = NonNullable<SessionSummary['ticks']>;
/** A repeated push arrives soon after the first, so only recent ticks can be the same step. */
const RECENT_TICKS = 40;
/** A bug belongs to the tick of its step, which was stamped at nearly the same time. */
const MAX_FINDING_DISTANCE_MS = 2000;

function addStepTick(ticks: SummaryTicks, { testerId, t, kind }: ProbeEvent): SummaryTicks {
  const isKnown = ticks.slice(-RECENT_TICKS).some((tick) => tick.testerId === testerId && tick.t === t);
  return isKnown ? ticks : [...ticks, { testerId, t, kind }];
}

function markFindingTick(ticks: SummaryTicks, { testerId, t, severity }: Finding): SummaryTicks {
  let nearest = -1;
  let shortestDistance = Infinity;
  ticks.forEach((tick, index) => {
    const distance = Math.abs(tick.t - t);
    if (tick.testerId !== testerId || distance >= shortestDistance) return;
    shortestDistance = distance;
    nearest = index;
  });
  const tick = ticks[nearest];
  if (!tick || shortestDistance > MAX_FINDING_DISTANCE_MS || tick.severity === severity) return ticks;
  return ticks.with(nearest, { ...tick, severity });
}

/** One pushed message. Pure, so that reconnect and ordering can be tested. */
export function applyMessage(state: DataState, message: ServerMessage): DataState {
  switch (message.type) {
    case 'settings':
      return { ...state, settings: message.settings };
    case 'projects':
      return { ...state, projects: message.projects };
    case 'session':
      return { ...state, sessions: upsertSession(state.sessions, message.session) };
    case 'session.removed': {
      const { [message.id]: _removed, ...details } = state.details;
      return { ...state, details, sessions: state.sessions.filter((session) => session.id !== message.id) };
    }
    case 'action':
      return { ...state, startedActions: { ...state.startedActions, [message.action.testerId]: message.action } };
    default:
      return applySessionMessage(state, message);
  }
}

/** Pushed summaries come without ticks: keep the ones collected so far. New sessions go first. */
function upsertSession(sessions: SessionSummary[], pushed: SessionSummary): SessionSummary[] {
  const index = sessions.findIndex((session) => session.id === pushed.id);
  if (index < 0) return [{ ...pushed, ticks: pushed.ticks ?? [] }, ...sessions];
  return sessions.with(index, { ...pushed, ticks: pushed.ticks ?? sessions[index]!.ticks ?? [] });
}

type SessionMessage = Extract<ServerMessage, { sessionId: string }>;
/** Updates the recording if it is loaded, and the summary shown in the sidebar. */
function applySessionMessage(state: DataState, message: SessionMessage): DataState {
  const { sessionId } = message;
  const loaded = state.details[sessionId];
  const detail = loaded && applyToDetail(loaded, message);
  const details = detail ? { ...state.details, [sessionId]: detail } : state.details;
  if (message.type !== 'event' && message.type !== 'finding') return { ...state, details };
  const sessions = state.sessions.map((session) =>
    session.id === sessionId ? updateSummary(session, message, detail) : session,
  );
  return { ...state, details, sessions };
}

/** Returns the same object when nothing changed, so that nothing renders again. */
function updateSummary(session: SessionSummary, message: SessionMessage, detail?: SessionData): SessionSummary {
  const ticks = session.ticks ?? [];
  if (message.type === 'event') {
    const updatedTicks = addStepTick(ticks, message.event);
    return updatedTicks === ticks ? session : { ...session, ticks: updatedTicks };
  }
  if (message.type === 'finding') {
    const updatedTicks = markFindingTick(ticks, message.finding);
    const bugCount = detail ? countOpenBugs(detail.findings) : session.bugCount;
    const isUnchanged = updatedTicks === ticks && bugCount === session.bugCount;
    return isUnchanged ? session : { ...session, ticks: updatedTicks, bugCount };
  }
  return session;
}

export const countOpenBugs = (findings: readonly Finding[]): number =>
  findings.filter((finding) => finding.triage !== 'dismissed').length;
