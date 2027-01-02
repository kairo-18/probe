import type {
  ConsoleEntry,
  ExplorationMap,
  Finding,
  NetworkEntry,
  ProbeEvent,
  SessionDetail,
  SessionSummary,
  Tester,
  Verb,
} from '@probe/contract';
import { capitalize } from '../lib/format.ts';
import { EDGES, FINDINGS, JOURNEYS, NODES, type PageId, PATHS } from './data.ts';
import { type MockSession, type MockTester, type MockWorld, stepsTaken } from './mock-world.ts';
import { pictureOf } from './page-layout.ts';
import type { ScriptStep } from './scripts.ts';

const NODE_OF_PAGE: Record<PageId, string> = {
  home: 'home',
  sailings: 'sailings',
  passengers: 'passengers',
  vehicle: 'vehicle',
  payment: 'payment',
  confirm: 'confirm',
  manage: 'manage',
  blank: 'lost',
};
const TOOL_OF_VERB: Record<string, string> = {
  open: 'navigate',
  click: 'click',
  tap: 'tap',
  'double-click': 'click',
  type: 'type',
  select: 'select_option',
  press: 'press_key',
  observe: 'read_page',
  'wait for': 'wait_for',
  'scroll to': 'scroll_into_view',
};

/** The bug whose step is a failed action. */
const FAILED_STEP_FINDING = 'F3';

const findingId = (session: MockSession, label: string) => session.id + '-' + label;
const findingAtStep = (session: MockSession, tester: MockTester, step: ScriptStep) =>
  session.findings.find((finding) => finding.testerId === tester.id && finding.k === step.k);

// ---------- steps ----------
export function toEvent(world: MockWorld, session: MockSession, tester: MockTester, step: ScriptStep): ProbeEvent {
  const { page, v, element } = step;
  const { w, h } = tester;
  const ok = step.findingLabel !== FAILED_STEP_FINDING;
  const url = session.url + PATHS[page];
  const { request, consoleEntry } = step;
  return {
    id: tester.id + '-' + step.k,
    testerId: tester.id,
    k: step.k,
    t: step.seconds * 1000,
    kind: stepKind(step),
    verb: step.verb as Verb,
    target: step.target,
    detail: step.detail,
    ok,
    url,
    path: PATHS[page],
    box: element ? world.findBox({ page, v, w, h }, element) : null,
    pointer: null,
    screenshot: pictureOf({ page, v, w, h }),
    tool: {
      name: 'browser.' + TOOL_OF_VERB[step.verb],
      input: toolInput(session, step),
      result: {
        ok,
        url,
        ...(request ? { requests: [request.slice(0, 3).join(' ')] } : {}),
        ...(consoleEntry && consoleEntry[0] !== 'info' ? { console: consoleEntry[1] } : {}),
      },
      durationMs: 180,
    },
    findingId: step.findingLabel ? (findingAtStep(session, tester, step)?.id ?? null) : null,
    mapNodeId: NODE_OF_PAGE[page],
  };
}

const stepKind = (step: ScriptStep): ProbeEvent['kind'] => (step.verb === 'observe' ? 'obs' : 'act');

function toolInput(session: MockSession, { verb, target, detail }: ScriptStep): object {
  switch (verb) {
    case 'observe':
      return { mode: 'accessibility_tree' };
    case 'open':
      return { url: session.url + target };
    case 'press':
      return { key: target };
    case 'type':
    case 'select':
      return detail ? { target, value: detail } : { target };
    case 'double-click':
      return { target, click_count: 2, delay_ms: 80 };
    default:
      return { target };
  }
}

export function toConsoleEntry(tester: MockTester, step: ScriptStep): ConsoleEntry | null {
  if (!step.consoleEntry) return null;
  const [level, message, source] = step.consoleEntry;
  return {
    id: tester.id + '-c' + step.k,
    testerId: tester.id,
    k: step.k,
    t: step.seconds * 1000,
    level,
    message,
    source,
  };
}

export function toNetworkEntry(session: MockSession, tester: MockTester, step: ScriptStep): NetworkEntry | null {
  if (!step.request) return null;
  const [method, path, status, type, durationMs] = step.request;
  return {
    id: tester.id + '-n' + step.k,
    testerId: tester.id,
    k: step.k,
    t: step.seconds * 1000,
    method,
    path,
    url: session.url + path,
    status,
    type,
    durationMs,
  };
}

// ---------- findings ----------
/** Adds the bug of a step to the session. Returns null when there is none, or it is known already. */
export function reportFinding(
  world: MockWorld,
  session: MockSession,
  tester: MockTester,
  step: ScriptStep,
): Finding | null {
  const label = step.findingLabel;
  if (!label || session.findings.some((finding) => finding.label === label)) return null;
  const source = FINDINGS[label]!;
  const { page, v } = source;
  const w = source.w ?? tester.w;
  const h = source.h ?? tester.h;
  const isUnverified = world.scenario === 'unverified';
  const replayCount = source.ver === 'Verified' ? 3 : 1;
  const finding: Finding = {
    id: findingId(session, label),
    label,
    sessionId: session.id,
    testerId: tester.id,
    testerName: tester.name,
    signInAs: tester.signInAs,
    eventId: tester.id + '-' + step.k,
    k: step.k,
    t: step.seconds * 1000,
    title: source.title,
    severity: source.sev,
    verification: isUnverified ? 'Intermittent' : source.ver,
    replays: { reproduced: isUnverified ? 1 : replayCount, completed: 3, planned: 3 },
    runsText: isUnverified ? '1 of 3 replays' : source.runs,
    triage: 'open',
    sentHistory: [],
    path: source.path,
    note: source.note,
    expected: source.exp,
    actual: source.act,
    steps: source.steps,
    evidence: source.ev,
    where: source.where,
    viewport: { w, h },
    screenshot: pictureOf({ page, v, w, h }),
    box: world.findBox({ page, v, w, h }, source.dt),
    repro: { actions: [{ do: 'goto', path: source.path }], checks: [{ type: 'textVisible', text: source.note }] },
    verificationNote: isUnverified
      ? 'Two of three replays ended on the vehicle step without the bug. It may depend on timing.'
      : null,
    mapNodeId: NODE_OF_PAGE[page],
    // In the order they were found, also when several are found at the same second.
    createdAt: world.now + session.findings.length,
  };
  session.findings.push(finding);
  return finding;
}

// ---------- sessions ----------
export function toTester(world: MockWorld, session: MockSession, tester: MockTester, index: number): Tester {
  const step = world.scripts[tester.script][tester.stepIndex];
  const stepCount = Math.max(0, tester.stepIndex);
  return {
    id: tester.id,
    index,
    name: tester.name,
    role: tester.role,
    signInAs: tester.signInAs,
    ...(tester.task ? { task: tester.task } : {}),
    strategy: tester.strategy,
    viewport: tester.w < 600 ? 'phone' : tester.w < 900 ? 'tablet' : 'desktop',
    w: tester.w,
    h: tester.h,
    modelLabel: tester.modelLabel,
    status: tester.status,
    statusReason: tester.statusReason,
    clockMs: tester.clockSeconds * 1000,
    clockAt: world.now,
    now: step ? describeStep(step) : '',
    usage: {
      inputTokens: 21_000 + stepCount * 2300,
      outputTokens: 900 + stepCount * 140,
      cacheReadTokens: 0,
      costUsd: session.baseCostUsd / session.testers.length + stepCount * 0.013,
    },
    hasFrames: false,
  };
}

const describeStep = ({ verb, target }: ScriptStep) =>
  verb === 'observe' ? 'Reading the page' : capitalize(verb) + ' ' + target;

/** As pushed: without ticks, which clients collect themselves. */
export function toSummary(world: MockWorld, session: MockSession): SessionSummary {
  const testers = session.testers.map((tester, index) => toTester(world, session, tester, index));
  return {
    id: session.id,
    projectId: session.projectId,
    projectName: world.projects.find((project) => project.id === session.projectId)?.name ?? session.projectId,
    name: session.name,
    targetUrl: session.url,
    instructions: session.instructions,
    createdAt: session.createdAt,
    endedAt: session.endedAt,
    endReason: session.endReason,
    ...(world.scenario === 'zero' && session.endedAt ? { review: sampleReview(session.testers[0]!.id) } : {}),
    modelRef: session.modelRef,
    modelLabel: session.modelLabel,
    billing: session.billing,
    budgetUsd: session.budgetUsd,
    maxMinutes: session.maxMinutes,
    maxTokens: session.maxTokens,
    strategies: [...new Set(testers.map((tester) => tester.strategy))],
    viewports: [...new Set(testers.map((tester) => tester.viewport))],
    testers,
    bugCount: session.findings.filter((finding) => finding.triage !== 'dismissed').length,
  };
}

export const toSummaryWithTicks = (world: MockWorld, session: MockSession): SessionSummary => ({
  ...toSummary(world, session),
  ticks: mapSteps(world, session, (tester, step) => {
    const severity = findingAtStep(session, tester, step)?.severity;
    return { testerId: tester.id, t: step.seconds * 1000, kind: stepKind(step), ...(severity ? { severity } : {}) };
  }),
});

export const toDetail = (world: MockWorld, session: MockSession): SessionDetail => ({
  ...toSummaryWithTicks(world, session),
  events: mapSteps(world, session, (tester, step) => toEvent(world, session, tester, step)),
  console: mapSteps(world, session, toConsoleEntry),
  network: mapSteps(world, session, (tester, step) => toNetworkEntry(session, tester, step)),
  steers: session.testers.flatMap((tester) => tester.notes),
  findings: session.findings.map((finding) => ({ ...finding })),
  map: toMap(world, session),
});

/** Converts every step taken in a session, leaving out nulls. */
const mapSteps = <T>(
  world: MockWorld,
  session: MockSession,
  convert: (tester: MockTester, step: ScriptStep) => T | null,
): T[] => session.testers.flatMap((tester) => stepsTaken(world, tester).flatMap((step) => convert(tester, step) ?? []));

const sampleReview = (testerId: string): SessionSummary['review'] => [
  { kind: 'cut-short', text: 'Wren was stopped by the time limit before finishing.', at: null },
  {
    kind: 'blocked',
    text: 'Wren could not use "Later sailings" on /timetable (3 tries). Last result: no response in 2 s.',
    at: { testerId, k: 3, t: 14_000 },
  },
  { kind: 'unopened', text: '2 known pages were never opened: /fares, /manage.', at: null },
];

// ---------- map ----------
export function toMap(world: MockWorld, session: MockSession): ExplorationMap {
  const steps = session.testers.flatMap((tester) => stepsTaken(world, tester));
  const isFound = (label: string) => session.findings.some((finding) => finding.label === label);

  const nodes: ExplorationMap['nodes'] = NODES.map((node) => {
    const isAtNode = node.test ?? ((step: { page: PageId }) => NODE_OF_PAGE[step.page] === node.id);
    const isReached = node.f ? isFound(node.f) : steps.some((step) => isAtNode(step));
    const reachedStatus = node.f ? 'failed' : 'tested';
    const findingLabels = node.f ? [node.f] : (node.bugs ?? []);
    return {
      id: node.id,
      kind: node.state ? 'state' : 'page',
      name: node.n,
      path: node.p,
      status: isReached ? reachedStatus : 'unexplored',
      description: node.desc ?? '',
      findingIds: findingLabels.filter(isFound).map((label) => findingId(session, label)),
      x: node.x,
      y: node.y,
    };
  });
  const pages = nodes.filter((node) => node.kind === 'page');
  const kindOf = (nodeId: string) => nodes.find((node) => node.id === nodeId)?.kind;
  return {
    nodes,
    edges: EDGES.map(([from, to]) => ({ from, to, kind: kindOf(to) === 'state' ? 'action' : 'link' })),
    journeys: Object.entries(JOURNEYS).map(([name, nodeIds]) => ({ name, nodeIds })),
    coverage: { pagesTested: pages.filter((page) => page.status === 'tested').length, pagesKnown: pages.length },
  };
}
