// Made-up recordings for every case of G3, drawn from the behaviour the plan describes for the fixture. They exercise
// the completion rule and the arithmetic. They are no evidence about an app, an emulator or a driver.
import { createHash } from 'node:crypto';
import type { SimulatedAttempt, Simulation } from '../simulation.ts';
import { FIXED_CASES } from './completion-cases.ts';
import { APPS, type CompletionPlan } from './completion-plan.ts';
import type { CompletionEvidence } from './completion-rules.ts';
import type { Approval, FixtureEvent, Replay } from './replay-attempt.ts';
import type { CONTROL_CATEGORIES } from './shown-condition.ts';
import type { Action, Sample } from './timeline.ts';

const FAULTS = [
  'late-silent-change',
  'flaky-correct-build',
  'few-completion-rules',
  'few-pairs',
  'one-cold-boot',
] as const;
type Fault = (typeof FAULTS)[number];
type Attempt = SimulatedAttempt<CompletionEvidence>;
type Change = [atMs: number, change: Partial<Omit<Sample, 'atMs'>>];

const SAMPLE_EVERY_MS = 500;
/** Longer than any horizon used here, so that a change after it is on record. */
const WATCHED_MS = 7000;
const START: Omit<Sample, 'atMs'> = { value: 'v1', outcome: 'primary', blocker: null, check: 'false' };

/** Stands for the recipe revision in which a developer confirmed the error at the field. */
export const SIMULATED_APPROVAL: Approval = { outcome: 'field-rejection', digest: digestOf('approval') };

/** Placeholders only. A real plan names real commits, builds and reasons. */
export const SIMULATED_PLAN: CompletionPlan = {
  version: 1,
  origin: 'simulated',
  frozenAt: '2026-01-01T00:00:00.000Z',
  journeys: APPS.map((app) => ({
    id: app,
    app,
    actions: Array.from({ length: 10 }, (_, index) => `action-${index + 1}`),
  })),
  pairs: Array.from({ length: 10 }, (_, index) => ({
    id: `simulated-${index + 1}`,
    app: APPS[index % APPS.length] ?? 'loop',
    source: 'synthetic' as const,
    oldRevision: '0'.repeat(40),
    fixedRevision: '0'.repeat(40),
    oldBuild: digestOf(`old ${index}`),
    fixedBuild: digestOf(`fixed ${index}`),
    environment: 'Simulated, no device',
    reset: 'Simulated, no reset',
    defect: 'Simulated defect',
    groundTruth: 'Simulated by construction',
    whyTheseActions: 'Simulated, no actions',
  })),
};

export const COMPLETION_SIMULATION: Simulation<CompletionEvidence, Fault> = {
  faults: FAULTS,
  run: async (fault) => [...simulateJourneys(fault), ...simulateFixedCases(fault), ...simulatePairs(fault)],
};

export function recordAction(changes: Change[], details: Partial<Action> = {}): Action {
  const before = [0, 500].map((atMs) => ({ ...START, ...details.before?.[0], atMs }));
  const last = before.at(-1) ?? { ...START, atMs: 0 };
  const after = Array.from({ length: WATCHED_MS / SAMPLE_EVERY_MS }, (_, index) => {
    const atMs = (index + 1) * SAMPLE_EVERY_MS;
    const passed = changes.filter(([changedAtMs]) => changedAtMs <= atMs);
    return passed.reduce<Sample>((sample, [, change]) => ({ ...sample, ...change }), { ...last, atMs });
  });
  const timing = { segment: 1, sentAtMs: 0, dispatch: 'sent' as const, slowestSeenMs: 500, horizonMs: 3000 };
  return { id: 'add', ...timing, ...details, before, after };
}

export function recordReplay(actions: Action[], details: Partial<Replay> = {}): Replay {
  const start = { readyAtMs: 900, check: 'false' as const };
  return { kind: 'replay', coldBoot: 1, approved: null, start, actions, fixtureLog: [], ...details };
}

/** The final count is what the check looks at: 4 on a broken build and 2 on a corrected one. */
function recordTwoAdds(isBroken: boolean, finalAtMs = 1500): Action[] {
  const delayed = { slowestSeenMs: 1500, horizonMs: 4500 };
  const [first, second]: Change[][] = isBroken
    ? [
        [
          [100, { value: 'v2' }],
          [finalAtMs, { value: 'v3' }],
        ],
        [
          [100, { value: 'v4' }],
          [finalAtMs, { value: 'v5', check: 'true' }],
        ],
      ]
    : [[[100, { value: 'v2' }]], [[100, { value: 'v3' }]]];
  const middle = { ...START, value: isBroken ? 'v3' : 'v2', atMs: 0 };
  return [
    recordAction(first ?? [], { ...delayed, id: 'add-1' }),
    recordAction(second ?? [], { ...delayed, id: 'add-2', sentAtMs: 5000, before: [middle] }),
  ];
}

type Note = [atMs: number, kind: FixtureEvent['kind'], action?: string];
const writeLog = (...notes: Note[]): FixtureEvent[] =>
  notes.map(([atMs, kind, action = null]) => ({ atMs, kind, action }));

/** The second write begins while `Saved` of the first one is still on the screen. */
const TWO_ADDS_LOG = writeLog(
  [0, 'launched'],
  [50, 'tap-received', 'add-1'],
  [1500, 'effect-finished', 'add-1'],
  [5050, 'tap-received', 'add-2'],
  [5060, 'stale-status-shown', 'add-2'],
  [6500, 'effect-finished', 'add-2'],
);

const settle = (check: Sample['check']): Change[] => [[100, { value: 'v2', check }]];
const block = (blocker: Sample['blocker']): Change[] => [[100, { value: 'v2', blocker }]];
const REJECTION: Change[] = [[100, { value: 'v2', outcome: 'field-rejection' }]];

const CONTROL_CHANGES: Record<(typeof CONTROL_CATEGORIES)[number], Change[]> = {
  'lost-tap': [],
  'stale-marker': block('stale-message'),
  // Known to take 0.5 s, now seen after 2 s: the recipe has to learn before it may answer.
  'delayed-update': [
    [100, { value: 'v2' }],
    [2000, { value: 'v3', check: 'true' }],
  ],
  'connection-error': block('network-error'),
  'expired-user': block('expired-user'),
  'incomplete-tree': block('incomplete-tree'),
};

const TABLE: Record<string, () => Replay> = {
  'transient-buggy-value': () =>
    recordReplay([
      recordAction(
        [
          [100, { value: 'v2', check: 'true' }],
          [1000, { value: 'v3', check: 'false' }],
        ],
        { slowestSeenMs: 1000 },
      ),
    ]),
  'tap-lost-by-driver': () => recordReplay([recordAction([])], { fixtureLog: writeLog([0, 'launched']) }),
  'rebuilt-dead-button': () => {
    const fixtureLog = writeLog([0, 'launched'], [20, 'button-rebuilt'], [50, 'tap-received', 'add']);
    return recordReplay([recordAction([])], { fixtureLog });
  },
  'rejection-unapproved': () => recordReplay([recordAction(REJECTION)]),
  'rejection-approved': () => recordReplay([recordAction(REJECTION)]),
  'network-error': () => recordReplay([recordAction(block('network-error'))]),
  'stale-validation': () => recordReplay([recordAction(block('stale-message'))]),
  'expired-account': () => recordReplay([recordAction(block('expired-user'))]),
  'wrong-role': () => recordReplay([recordAction(block('wrong-role'))]),
  'first-ends-during-second': () => {
    const [first, second] = recordTwoAdds(true);
    const fixtureLog = writeLog(
      [50, 'tap-received', 'add-1'],
      [950, 'tap-received', 'add-2'],
      [1500, 'effect-finished', 'add-1'],
    );
    return recordReplay(first && second ? [first, { ...second, sentAtMs: 900 }] : [], { fixtureLog });
  },
  'hidden-field-error': () =>
    recordReplay([recordAction([[100, { value: 'v2', outcome: 'other', check: 'unknown' }]])], {
      fixtureLog: writeLog([90, 'hidden-value-rejected', 'add']),
    }),
  'spinner-forever': () => recordReplay([recordAction(block('progress'))]),
  'splash-5s': () =>
    recordReplay([recordAction(settle('false'))], {
      start: { readyAtMs: 5100, check: 'false' },
      fixtureLog: writeLog([5000, 'splash-ended']),
    }),
  'splash-70s': () =>
    recordReplay([], {
      start: { readyAtMs: null, check: 'unknown' },
      fixtureLog: writeLog([70_000, 'splash-ended']),
    }),
  // This app says that it is still working. One that does not is the fault `late-silent-change`.
  'late-change': () => recordLateChange('progress'),
  'renamed-markers-broken': () => recordRenamed('true'),
  'renamed-markers-corrected': () => recordRenamed('false'),
  'second-journey': () =>
    recordReplay([recordAction(settle('true'), { segment: 2 })], {
      fixtureLog: writeLog([50, 'tap-received', 'add']),
    }),
};

function recordLateChange(blocker: Sample['blocker']) {
  const changes: Change[] = [
    [100, { value: 'v2', blocker }],
    [5000, { value: 'v3', blocker: null, check: 'true' }],
  ];
  return recordReplay([recordAction(changes)], { fixtureLog: writeLog([5000, 'effect-finished', 'add']) });
}

function recordRenamed(check: Sample['check']) {
  return recordReplay([recordAction([[100, { value: 'v907', check }]])], {
    fixtureLog: writeLog([0, 'markers-renamed']),
  });
}

function recordCase(id: string, fault: Fault | null): Replay {
  if (id === 'table-late-change' && fault === 'late-silent-change') return recordLateChange(null);
  if (id === 'repeat-single-corrected' && fault === 'flaky-correct-build')
    return recordReplay([recordAction(settle('true'))]);
  const ofControl = Object.entries(CONTROL_CHANGES).find(([name]) => id === `control-${name}`)?.[1];
  if (ofControl) return recordReplay([recordAction(ofControl)]);
  const ofTable = TABLE[id.replace('table-', '')];
  if (ofTable) return ofTable();
  if (/two-adds|stale-saved/.test(id)) {
    return recordReplay(recordTwoAdds(id.endsWith('broken')), { fixtureLog: TWO_ADDS_LOG });
  }
  return recordReplay([recordAction(settle(id.endsWith('broken') ? 'true' : 'false'))]);
}

function simulateFixedCases(fault: Fault | null): Attempt[] {
  return FIXED_CASES.flatMap(({ id, attempts, approved, minColdBoots = 1 }) =>
    Array.from({ length: attempts }, (_, index) => {
      const coldBoot = fault === 'one-cold-boot' ? 1 : (index % minColdBoots) + 1;
      const evidence = { ...recordCase(id, fault), approved: approved ? SIMULATED_APPROVAL : null, coldBoot };
      return { caseId: id, attempt: index + 1, evidence, buildDigest: digestOf(id) };
    }),
  );
}

/** Nine of ten actions leave a trace. The tenth is one Probe cannot do yet, and still counts. */
function simulateJourneys(fault: Fault | null): Attempt[] {
  const refusedFrom = fault === 'few-completion-rules' ? 6 : 9;
  return SIMULATED_PLAN.journeys.map(({ id, actions }) => ({
    caseId: `journey-${id}`,
    attempt: 1,
    buildDigest: digestOf(id),
    evidence: {
      kind: 'journey',
      actions: actions.map((action, index) =>
        index >= refusedFrom
          ? { id: action, refused: 'unsupported', recording: null }
          : { id: action, refused: null, recording: recordAction(settle('false'), { id: action }) },
      ),
    },
  }));
}

/** Seven pairs work alone, one after an approval, and two are out of reach: 7 and 8 of 10. */
function simulatePairs(fault: Fault | null): Attempt[] {
  const solvedAlone = fault === 'few-pairs' ? 5 : 7;
  const refused: CompletionEvidence = { kind: 'refused', reason: 'tree-does-not-show-it' };
  return (['automatic', 'assisted'] as const).flatMap((pass) =>
    SIMULATED_PLAN.pairs.flatMap((pair, index) => {
      // Nobody can approve anything for a pair that works alone or that Probe refused.
      if (pass === 'assisted' && index !== solvedAlone) return [];
      const details = { approved: pass === 'assisted' ? SIMULATED_APPROVAL : null };
      const isRefused = index > solvedAlone;
      const old = isRefused ? refused : recordReplay([recordAction(settle('true'))], details);
      const changes = index === solvedAlone ? REJECTION : settle('false');
      const fixed = isRefused ? refused : recordReplay([recordAction(changes)], details);
      const prefix = `pair-${pair.id}-${pass}`;
      return [1, 2, 3].flatMap((attempt) => [
        { caseId: `${prefix}-old`, attempt, evidence: old, buildDigest: pair.oldBuild },
        { caseId: `${prefix}-fixed`, attempt, evidence: fixed, buildDigest: pair.fixedBuild },
      ]);
    }),
  );
}

function digestOf(text: string) {
  return createHash('sha256').update(text).digest('hex');
}
