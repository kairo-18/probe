import assert from 'node:assert/strict';
import { test } from 'node:test';
import type {
  ConsoleEntry,
  ExplorationMap,
  Finding,
  ModelInfo,
  NetworkEntry,
  ProbeEvent,
  Tester,
} from '@probe/contract';
import {
  formatAge,
  formatBytes,
  formatClock,
  formatSize,
  portOf,
  spendText,
  bareUrl,
  splitUrl,
  stageTag,
  stepText,
  formatTokens,
} from '../../src/lib/format.ts';
import { chunkOf, frameAt } from '../../src/lib/frames.ts';
import { defaultModel, filterModels, providersOf, sortModels } from '../../src/lib/models.ts';
import {
  stepsAtNode,
  fitView,
  isJourneyLeg,
  connectorPath,
  sendHereText,
  viewportFor,
  zoomAt,
} from '../../src/lib/mapview.ts';
import { formProblem, planSummary, planTesters, targetError } from '../../src/lib/plan.ts';
import { testerClock, filterFindings, neighbour, nextBug, sessionAge, stepIndexAt } from '../../src/lib/select.ts';
import { BINDINGS, SHORTCUT_HELP, matchShortcut, type KeyInfo } from '../../src/lib/shortcuts.ts';
import { fitPage, layoutOverlay } from '../../src/lib/stage.ts';
import { timeMarks, buildTicks } from '../../src/lib/ticks.ts';
import { findEvidence } from '../../src/lib/evidence-link.ts';
import { runOutcome, runResultText } from '../../src/lib/run-outcome.ts';
import { findCommands } from '../../src/lib/commands.ts';
import { pushToast, type Toast } from '../../src/lib/toasts.ts';

test('times, sizes and addresses', () => {
  assert.equal(formatClock(91_900), '1:31');
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(3_725_000), '62:05');
  assert.equal(formatClock(-5), '0:00');
  assert.equal(formatTokens(900), '900 tokens');
  assert.equal(formatTokens(184_300), '184k tokens');
  assert.equal(formatTokens(1_250_000), '1.3M tokens');
  assert.equal(formatBytes(4.2 * 1024 ** 3), '4.2 GB');
  assert.equal(formatSize(767, 800), '767 × 800');
  assert.deepEqual(splitUrl('http://localhost:3000/a?b=1#c'), { host: 'http://localhost:3000', path: '/a?b=1#c' });
  assert.equal(splitUrl('http://x').path, '/');
  assert.equal(portOf('http://localhost:3000/x'), ':3000');
  assert.equal(portOf('https://example.com/a:80'), '');
  const now = 1e12;
  assert.deepEqual(
    [1, 12, 200, 60 * 30].map((m) => formatAge(now - m * 60_000, now)),
    ['now', '12m', '3h', '1d'],
  );
});
test('stage tags read as sentences', () => {
  assert.equal(stageTag('Wren', { verb: 'type', target: 'Card number' }), 'Wren typed in Card number');
  assert.equal(stageTag('Wren', { verb: 'observe', target: 'A long note' }), 'Wren is reading');
  assert.equal(stageTag('Wren', { verb: 'go back', target: '' }), 'Wren went back');
  assert.equal(stepText({ verb: 'observe', target: 'x' }), 'Read the page');
});
test('dollars only where use is billed', () => {
  const t = { usage: { inputTokens: 40_000, outputTokens: 2_000, cacheReadTokens: 9, costUsd: 0.25 } } as Tester;
  assert.equal(spendText({ billing: 'api', budgetUsd: 5, testers: [t, t] }), '$0.50 of $5.00');
  assert.equal(spendText({ billing: 'subscription', budgetUsd: 5, testers: [t] }), '42k tokens');
  const long = { usage: { ...t.usage, cacheReadTokens: 8_000_000 } } as Tester;
  assert.equal(
    spendText({ billing: 'subscription', budgetUsd: 5, maxTokens: 10_000_000, testers: [long] }),
    '8.0M of 10.0M tokens',
  );
  assert.equal(
    planSummary({
      estimateUsd: null,
      billing: 'subscription',
      billingLabel: 'ChatGPT subscription',
      budgetUsd: 5,
      maxMinutes: 10,
      maxTokens: 10_000_000,
    }),
    'Counts toward your ChatGPT subscription. Stops at 10.0M tokens or 10 minutes, whichever comes first.',
  );
});
test('ticks: heights, fading, and bugs survive merging', () => {
  assert.deepEqual(
    buildTicks(
      [
        { t: 10, kind: 'act' },
        { t: 50, kind: 'obs' },
      ],
      100,
      20,
    ),
    [
      { x: 10, height: 50, color: 'var(--tx3)' },
      { x: 50, height: 25, color: 'var(--line2)' },
    ],
  );
  const many = Array.from({ length: 5000 }, (_, i) => ({
    t: i,
    kind: 'act' as const,
    ...(i % 100 === 0 ? { severity: 'High' as const } : {}),
  }));
  const out = buildTicks(many, 5000);
  assert.ok(out.length < 460);
  assert.equal(out.filter((tick) => tick.height === 100).length, 50);
});
test('time marks adapt', () => {
  assert.deepEqual(timeMarks(50_000), [0, 10_000, 20_000, 30_000, 40_000]);
  assert.equal(timeMarks(106_000)[1], 15_000);
  assert.equal(timeMarks(300_000)[1], 60_000);
  assert.ok(timeMarks(3_600_000).length <= 13);
});
test('stage fits and keeps the tag on the page', () => {
  const container = { w: 1000, h: 1000 };
  const page = { w: 1280, h: 800 };
  assert.deepEqual(fitPage(container, page), { scale: 0.78125, left: 0, top: 188 });
  assert.equal(fitPage(container, page, true).top, 0);
  assert.equal(fitPage({ w: 0, h: 10 }, page).scale, 0);
  const low = layoutOverlay({ box: { x: 1200, y: 760, w: 70, h: 38 }, tag: 'Wren clicked Continue' }, page, 0.5);
  assert.ok(low.tag.y < 760, 'above when there is no room below');
  assert.ok(low.tag.x + 21 * low.tag.size * 0.62 < 1280);
  const o = layoutOverlay({ box: { x: 100, y: 100, w: 200, h: 50 }, tag: 'x' }, page, 1);
  assert.deepEqual(o.box, { x: 94, y: 94, w: 212, h: 62 });
  assert.equal(o.cursor.x + o.cursor.size / 2, 224);
  assert.equal(o.border, 2);
  assert.equal(
    layoutOverlay({ box: { x: 0, y: 0, w: 9, h: 9 }, tag: '', pointer: { x: 5, y: 7 } }, { w: 100, h: 100 }, 1).cursor
      .y,
    7 - 13,
  );
});
test('map: fit, zoom at a point, routes', () => {
  const nodes = [
    { x: 0, y: 330 },
    { x: 720, y: 50 },
    { x: 0, y: 630 },
  ];
  assert.deepEqual(fitView(nodes, 896, 813), { k: 1, x: 13, y: 44 });
  const v = { x: 10, y: 20, k: 1 },
    z = zoomAt(v, 1.5, 300, 200);
  assert.equal((300 - z.x) / z.k, 290);
  assert.equal((200 - z.y) / z.k, 180);
  assert.equal(zoomAt(v, 9, 0, 0).k, 2);
  assert.equal(zoomAt(v, 0.1, 0, 0).k, 0.4);
  assert.equal(connectorPath({ x: 0, y: 330 }, { x: 180, y: 50 }), 'M150 353H165V73H180');
  assert.equal(connectorPath({ x: 180, y: 330 }, { x: 180, y: 220 }), 'M255 330V266');
  assert.equal(connectorPath({ x: 180, y: 330 }, { x: 360, y: 330 }), 'M330 353H360');
  assert.equal(connectorPath({ x: 0, y: 100 }, { x: 360, y: 100 }, [{ x: 180, y: 100 }]), 'M75 100V85H435V100');
  assert.ok(isJourneyLeg(['a', 'b', 'c'], 'c', 'b'));
  assert.ok(!isJourneyLeg(['a', 'b', 'c'], 'a', 'c'));
});
test('map: activity is latest first across testers (C-13), and the prefilled text (C-15)', () => {
  const e = (testerId: string, t: number) => ({ testerId, t, mapNodeId: 'n', findingId: null }) as ProbeEvent;
  const map = {
    nodes: [{ id: 'n', kind: 'page', findingIds: [] }],
    edges: [],
    journeys: [],
    coverage: { pagesKnown: 1, pagesTested: 1 },
  } as never;
  assert.deepEqual(
    stepsAtNode(map, 'n', { a: [e('a', 1), e('a', 5)], b: [e('b', 3), e('b', 4)] }, 3).map((x) => x.t),
    [5, 4, 3],
  );
  assert.match(sendHereText({ kind: 'page', name: 'Home', path: '/' }), /^Go to \/ and test/);
  assert.match(
    sendHereText({ kind: 'state', name: 'Continue covered', path: '390 px wide' }),
    /^Reach the state “Continue covered”/,
  );
  assert.deepEqual(viewportFor(['phone', 'phone'], ['desktop']), ['phone']);
  assert.deepEqual(viewportFor(['phone', 'desktop'], ['tablet']), ['tablet']);
});
test('clock, age and step lookup', () => {
  assert.equal(testerClock({ status: 'running', clockMs: 5000, clockAt: 100 }, 1100), 6000);
  assert.equal(testerClock({ status: 'paused', clockMs: 5000, clockAt: 100 }, 1100), 5000);
  assert.equal(testerClock({ status: 'running', clockMs: 5000, clockAt: 100 }, 0), 5000);
  const s = (status: string) => ({ testers: [{ status }], createdAt: 0, endedAt: 0 }) as never;
  assert.deepEqual(
    ['running', 'queued', 'paused', 'done'].map((x) => sessionAge(s(x), 3_600_000 * 3).text),
    ['live', 'live', 'paused', '3h'],
  );
  const E = [{ t: 2000 }, { t: 6000 }, { t: 10_000 }];
  assert.deepEqual(
    [0, 2000, 5000, 6000, 99_999].map((t) => stepIndexAt(E, t)),
    [0, 0, 0, 1, 2],
  );
  assert.equal(stepIndexAt([], 5), 0);
});
test('findings: filters, next selection, next bug wraps', () => {
  const F = [
    ['a', 9000, 'open'],
    ['b', 1000, 'open'],
    ['c', 5000, 'dismissed'],
  ].map(([id, t, triage]) => ({ id, t, triage })) as unknown as Finding[];
  assert.deepEqual(
    filterFindings(F, 'open').map((f) => f.id),
    ['a', 'b'],
  );
  assert.equal(neighbour(F, 'b'), 'c');
  assert.equal(neighbour(F, 'c'), 'b');
  assert.equal(neighbour([F[0]!], 'a'), null);
  assert.equal(nextBug(F, 1000)?.id, 'c');
  assert.equal(nextBug(F, 9000)?.id, 'b');
  assert.equal(nextBug([], 0), null);
});
const m = (id: string, billing: ModelInfo['billing'], policy: ModelInfo['policy'] = 'ok'): ModelInfo => ({
  ref: 'opencode:p/' + id,
  harness: 'opencode',
  providerId: 'p',
  modelId: id,
  label: id,
  vision: true,
  billing,
  billingLabel: billing,
  policy,
  policyNote: null,
});
test('models: included first, paid never preselected', () => {
  const h = {
    id: 'opencode' as const,
    label: 'OpenCode',
    path: '/x',
    version: '1',
    status: 'ready' as const,
    detail: '',
    models: [
      m('paid', 'api'),
      m('claude', 'subscription', 'blocked'),
      m('copilot', 'subscription', 'caution'),
      m('huh', 'unknown'),
      m('go', 'subscription'),
      m('free', 'free'),
    ],
  };
  assert.deepEqual(
    sortModels(h.models).map((x) => x.modelId),
    ['go', 'copilot', 'free', 'paid', 'huh', 'claude'],
  );
  const none = { harness: null, modelRef: null };
  assert.equal(defaultModel([h], none)?.modelId, 'go');
  assert.equal(
    defaultModel([{ ...h, models: [m('paid', 'api'), m('huh', 'unknown'), m('c', 'free', 'caution')] }], none),
    null,
  );
  assert.equal(
    defaultModel([h], { harness: null, modelRef: 'opencode:p/paid' })?.modelId,
    'paid',
    'the saved default is the user’s own choice',
  );
  assert.equal(
    defaultModel([h], { harness: null, modelRef: 'opencode:p/claude' })?.modelId,
    'go',
    'never a blocked one',
  );
  assert.deepEqual(
    filterModels(h.models, 'sub go').map((x) => x.modelId),
    ['go'],
  );
  assert.equal(
    providersOf(h).reduce((a, p) => a + p.models, 0),
    6,
  );
});
test('launch plan rules and form errors', () => {
  assert.deepEqual(
    planTesters(['exploratory', 'edge-cases', 'responsive'], ['desktop', 'phone'], 3).map((t) => [t.name, t.role, t.w]),
    [
      ['Wren', 'First-time visitor', 1280],
      ['Otis', 'Edge cases', 1280],
      ['Juno', 'Responsive', 390],
    ],
  );
  assert.deepEqual(
    planTesters(['exploratory'], ['desktop', 'tablet'], 3).map((t) => t.viewport),
    ['desktop', 'tablet', 'desktop'],
  );
  assert.equal(planTesters(['exploratory'], ['phone'], 1)[0]!.viewport, 'phone');
  assert.equal(planTesters([], [], 6).length, 6);
  assert.equal(planTesters(['exploratory'], ['desktop'], 8).length, 8);
  assert.deepEqual(
    planTesters(
      ['exploratory', 'edge-cases'],
      ['desktop', 'phone'],
      2,
      [],
      [
        { name: 'Aria', role: 'Security auditor', strategy: 'edge-cases', viewport: 'phone', task: 'Test auth flows' },
        { name: 'Devon', role: 'Checkout QA', task: 'Verify coupon stacking' },
      ],
    ).map((t) => [t.name, t.role, t.strategy, t.viewport, t.task]),
    [
      ['Aria', 'Security auditor', 'edge-cases', 'phone', 'Test auth flows'],
      ['Devon', 'Checkout QA', 'edge-cases', 'desktop', 'Verify coupon stacking'],
    ],
  );
  const f = {
    mode: 'url' as const,
    projectId: '',
    url: 'localhost',
    newName: '',
    newPath: '',
    appPath: '',
    newStartCommand: '',
    instructions: '',
    strategies: [],
    viewports: [],
  };
  assert.equal(formProblem(f, true, false)?.field, 'target', 'in the order the form reads');
  const filled = { ...f, url: 'http://a', instructions: 'x' };
  assert.deepEqual(formProblem(filled, true, false), {
    message: 'Choose at least one strategy.',
    field: 'strategies',
  });
  const g = { ...f, strategies: ['exploratory' as const], viewports: ['phone' as const], instructions: 'x' };
  assert.match(formProblem(g, true, false)!.message, /full URL/);
  assert.match(formProblem({ ...g, url: 'http://a' }, false, false)!.message, /model/);
  assert.equal(formProblem({ ...g, url: 'http://a' }, true, false), null);
  assert.equal(
    formProblem({ ...g, url: 'http://a', instructions: '', customTesters: [{ task: 'Check cart' }] }, true, false),
    null,
  );
  assert.deepEqual(
    formProblem(
      {
        ...g,
        url: 'http://a',
        instructions: '',
        customTesters: [
          { name: 'Aria', task: 'Check cart' },
          { name: 'Devon', task: '' },
        ],
      },
      true,
      false,
    ),
    {
      message: 'Write shared instructions, or add a task for Devon.',
      field: 'testers',
      testerIndex: 1,
    },
  );
  assert.equal(
    formProblem(
      { ...g, url: 'http://a', strategies: [], viewports: [], customTesters: [{ task: 'Check cart' }] },
      true,
      false,
    ),
    null,
  );
  assert.equal(
    formProblem({ ...g, url: 'http://a', customTesters: [{ task: 'Use password [masked]' }] }, true, false)?.field,
    'testers',
  );
  const masked = { ...g, url: 'http://a', instructions: 'Use password [masked]' };
  assert.match(formProblem(masked, true, false)!.message, /real value/);
  assert.equal(
    planSummary({ estimateUsd: 3.3, billing: 'api', billingLabel: '', budgetUsd: 5, maxMinutes: 10 }),
    'Likely to cost about $3.30. Stops at $5.00 or 10 minutes, whichever comes first.',
  );
  assert.doesNotMatch(
    planSummary({
      estimateUsd: null,
      billing: 'subscription',
      billingLabel: 'ChatGPT subscription',
      budgetUsd: 5,
      maxMinutes: 10,
    }),
    /\$/,
  );
});
test('shortcuts respect focus, view, overlays and case', () => {
  const k = (key: string, x: Partial<KeyInfo> = {}): KeyInfo => ({ key, meta: false, ctrl: false, alt: false, ...x });
  assert.equal(matchShortcut(k('N'), 'live', 'other', false), 'new');
  assert.equal(matchShortcut(k('n'), 'live', 'text', false), null);
  assert.equal(matchShortcut(k('n', { meta: true }), 'live', 'other', false), null);
  assert.equal(matchShortcut(k('k', { ctrl: true }), 'live', 'text', false), 'palette');
  assert.equal(matchShortcut(k('k'), 'findings', 'other', false), 'prevFinding');
  assert.equal(matchShortcut(k(' '), 'live', 'button', false), null);
  assert.equal(matchShortcut(k(' '), 'live', 'other', false), 'pauseAll');
  assert.equal(matchShortcut(k(' '), 'replay', 'range', false), 'play');
  assert.equal(matchShortcut(k('ArrowLeft'), 'replay', 'range', false), null);
  assert.equal(matchShortcut(k('ArrowLeft'), 'map', 'other', false), 'panLeft');
  assert.equal(matchShortcut(k('Enter', { meta: true }), 'new', 'text', false), 'launch');
  assert.equal(matchShortcut(k('a'), 'findings', 'other', true), null);
  assert.equal(matchShortcut(k('Escape'), 'live', 'text', true), 'escape');
});
test('every shortcut is in the Settings list, once', () => {
  assert.deepEqual(SHORTCUT_HELP.flatMap((h) => h.actions).sort(), BINDINGS.map((b) => b.action).sort());
});
test('frames: lookup and Range runs', () => {
  const F = Array.from({ length: 70 }, (_, i) => ({ t: i * 100, offset: i * 10, length: 10 }));
  assert.equal(frameAt(F, -1), -1);
  assert.equal(frameAt(F, 0), 0);
  assert.equal(frameAt(F, 250), 2);
  assert.equal(frameAt(F, 1e9), 69);
  assert.equal(frameAt([], 5), -1);
  assert.deepEqual(chunkOf(F, 40), { first: 32, last: 63, offset: 320, length: 320 });
  assert.deepEqual(chunkOf(F, 69), { first: 64, last: 69, offset: 640, length: 60 });
});
test('toasts: bugs are counted together, and news never takes away an answer', () => {
  const toast = (id: number, kind: Toast['kind']): Toast => ({ id, text: 'T' + id, color: '', kind });
  const idsAfter = (...added: Toast[]) => added.reduce<Toast[]>(pushToast, []).map(({ id }) => id);
  assert.deepEqual(idsAfter(toast(1, 'answer'), toast(2, 'answer')), [2]);
  assert.deepEqual(idsAfter(toast(1, 'answer'), toast(2, 'news'), toast(3, 'bug')), [3, 1, 2]);
  assert.deepEqual(idsAfter(toast(1, 'news'), toast(2, 'answer')), [2, 1]);
  const bugs = [1, 2, 3].map((id) => toast(id, 'bug')).reduce<Toast[]>(pushToast, []);
  assert.deepEqual(
    bugs.map(({ text }) => text),
    ['3 bugs found. Latest: T3'],
  );
});
test('evidence leads to the request or error it quotes, and to nothing else', () => {
  const request = (k: number, durationMs: number, status: number | null = 201) =>
    ({ k, t: k * 1000, method: 'POST', path: '/api/bookings', status, durationMs }) as NetworkEntry;
  const requests = [request(1, 912), request(2, 934), request(9, 934), request(3, 5, null)];
  const errors = [{ k: 2, t: 2000, message: 'TypeError: total is undefined at pay' }] as ConsoleEntry[];
  const find = (line: string) => findEvidence(line, { k: 4 }, requests, errors);
  assert.deepEqual(find('POST /api/bookings  201  934 ms'), { tab: 'network', k: 2, t: 2000 });
  assert.equal(find('POST /api/bookings  failed  5 ms')?.k, 3);
  assert.equal(find('POST /api/bookings  500  934 ms'), null);
  assert.deepEqual(find('TypeError: total is undefined'), { tab: 'console', k: 2, t: 2000 });
  assert.equal(find('page shows "Total"'), null);
});
test('a finished run is summed up without counting dismissed bugs or mixing pages and scenarios', () => {
  const findings = [
    { triage: 'open', verification: 'Verified' },
    { triage: 'accepted', verification: 'Not verified' },
    { triage: 'dismissed', verification: 'Verified' },
  ] as Finding[];
  const node = (kind: 'page' | 'state', status: string) => ({ kind, status });
  const nodes = [node('page', 'tested'), node('page', 'failed'), node('page', 'unexplored'), node('state', 'failed')];
  const map = { nodes, edges: [], journeys: [] } as unknown as ExplorationMap;
  assert.equal(runResultText(findings, map), '2 bugs, 1 verified, 2 of 3 known pages reached');
  assert.equal(runResultText([], map), '0 bugs, 2 of 3 known pages reached');
  assert.equal(runOutcome({ endReason: 'completed', review: [] }).title, 'Run complete');
  assert.equal(runOutcome({ endReason: 'time-limit' }).title, 'Testing incomplete');
});
test('the palette finds a command by its words in any order', () => {
  const commands = ['Stop all testers', 'Page: Timetable /timetable'].map((name) => ({ id: name, name, run() {} }));
  assert.deepEqual(
    findCommands(commands, 'testers stop').map(({ id }) => id),
    ['Stop all testers'],
  );
  assert.equal(findCommands(commands, '').length, 2);
  assert.equal(findCommands(commands, 'timetable').length, 1);
});

test('a desktop app is shown by where it is, and needs no URL', () => {
  assert.equal(bareUrl('electron:///Users/me/My%20App.app'), '/Users/me/My App.app');
  assert.deepEqual(splitUrl('electron:///Users/me/jot'), { host: '', path: '/Users/me/jot' });
  assert.deepEqual(splitUrl('file:///Users/me/jot/index.html'), { host: '', path: '/index.html' });
  assert.deepEqual(splitUrl('http://localhost:3000/fares'), { host: 'http://localhost:3000', path: '/fares' });
  assert.match(targetError({ mode: 'electron', appPath: ' ', newName: '', url: '' }, false), /Choose the Electron app/);
  assert.equal(targetError({ mode: 'electron', appPath: '~/jot', newName: '', url: '' }, false), '');
});
