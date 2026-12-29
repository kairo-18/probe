import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttemptRow } from '../gates/attempt-row.ts';
import { FIXED_CASES } from '../gates/completion/completion-cases.ts';
import { type CompletionPlan, parseCompletionPlan } from '../gates/completion/completion-plan.ts';
import { completeAction, hasValidRule } from '../gates/completion/completion-rule.ts';
import { type CompletionEvidence, createCompletionRules } from '../gates/completion/completion-rules.ts';
import {
  SIMULATED_APPROVAL,
  SIMULATED_PLAN,
  recordAction,
  recordReplay,
} from '../gates/completion/completion-simulation.ts';
import { type Replay, decideAttempt } from '../gates/completion/replay-attempt.ts';
import { CONTROL_CATEGORIES } from '../gates/completion/shown-condition.ts';
import type { Sample } from '../gates/completion/timeline.ts';
import { decideGate } from '../gates/decide.ts';
import { APPROVED, asDevice, makeRows } from './gates-samples.ts';

type Rows = AttemptRow<CompletionEvidence>[];
const PLAN = parseCompletionPlan(JSON.stringify({ ...SIMULATED_PLAN, origin: 'device' }));
const RULES = createCompletionRules(PLAN);
const load = async (fault?: string) =>
  asDevice(await makeRows<CompletionEvidence>({ ...RULES, planDigest: PLAN.digest, ...(fault && { fault }) }));
const complete = await load();
const decide = (rows: Rows, rules = RULES) => decideGate(rules, rows, APPROVED);
const reasonOf = (action: Parameters<typeof completeAction>[0]) => {
  const completion = completeAction(action);
  return completion.isComplete ? null : completion.reason;
};

test('an action is complete only when its own effect was seen to settle', () => {
  assert.equal(reasonOf(recordAction([[100, { value: 'v2' }]])), null);
  // A marker that is used again has to leave and come back.
  assert.equal(
    reasonOf(
      recordAction(
        [
          [500, { value: 'v2' }],
          [1000, { value: 'v1' }],
        ],
        { slowestSeenMs: 1000 },
      ),
    ),
    null,
  );
  assert.equal(reasonOf(recordAction([])), 'no-effect');
  assert.equal(reasonOf(recordAction([[100, { value: 'v2' }]], { dispatch: 'uncertain' })), 'dispatch-uncertain');
  assert.equal(reasonOf(recordAction([[2500, { value: 'v2' }]])), 'not-settled');
  assert.equal(reasonOf(recordAction([[1500, { value: 'v2' }]])), 'later-than-known');
  assert.equal(reasonOf(recordAction([[100, { value: 'v2', blocker: 'progress' }]])), 'not-settled');
  assert.equal(reasonOf(recordAction([[100, { value: 'v2', blocker: 'network-error' }]])), 'network-error');
  assert.equal(reasonOf(recordAction([[100, { value: null }]])), 'anchor-not-readable');
});

test('the horizon is long enough, bounded and watched without gaps', () => {
  const effect = recordAction([[100, { value: 'v2' }]]);
  assert.equal(reasonOf({ ...effect, slowestSeenMs: 1500 }), 'wrong-horizon');
  assert.equal(reasonOf({ ...effect, slowestSeenMs: 7000, horizonMs: 20_000 }), 'too-slow-to-check');
  assert.equal(reasonOf({ ...effect, horizonMs: 9000 }), 'not-watched-to-the-horizon');
  assert.equal(
    reasonOf({ ...effect, after: effect.after.filter(({ atMs }) => atMs !== 1500 && atMs !== 2000) }),
    'not-watched-closely',
  );
  assert.equal(reasonOf({ ...effect, after: [] }), 'not-watched-to-the-horizon');
  const [before] = effect.before;
  assert.ok(before);
  const clock = [before, { ...before, atMs: 500, value: 'v9' }];
  assert.equal(reasonOf({ ...effect, before: clock }), 'anchor-not-usable', 'changes without a tap');
});

test('a rule is valid only when it needs the effect and ignores the bug check', () => {
  const effect = recordAction([[100, { value: 'v2', check: 'true' }]]);
  assert.equal(hasValidRule(effect), true);
  assert.equal(hasValidRule(recordAction([])), false);
  assert.equal(hasValidRule({ ...effect, before: [] }), false);
});

test('only a complete replay reproduces or clears a bug', () => {
  const shown = recordAction([[100, { value: 'v2', check: 'true' }]]);
  const gone = recordAction([[100, { value: 'v2' }]]);
  const verdictOf = (...input: Parameters<typeof recordReplay>) => {
    const { verdict, reason } = decideAttempt(recordReplay(...input));
    return reason ?? verdict;
  };
  assert.equal(verdictOf([shown]), 'reproduced');
  assert.equal(verdictOf([gone]), 'absent');
  assert.equal(verdictOf([]), 'no-actions');
  assert.equal(verdictOf([gone], { start: { readyAtMs: 60_001, check: 'false' } }), 'start-not-ready');
  assert.equal(verdictOf([shown], { start: { readyAtMs: 900, check: 'true' } }), 'starting-data-differs');
  assert.equal(verdictOf([shown, { ...gone, segment: 2, sentAtMs: 5000 }]), 'mixes-two-journeys');
  assert.equal(verdictOf([gone, { ...gone, sentAtMs: 2900 }]), 'actions-overlap');
  const [before] = shown.before;
  assert.ok(before);
  const alreadyTrue = [before, { ...before, atMs: 500, check: 'true' as const }];
  assert.equal(verdictOf([{ ...shown, before: alreadyTrue }]), 'check-not-false-before');
  assert.equal(verdictOf([recordAction([[100, { value: 'v2', check: 'unknown' }]])]), 'check-not-readable');
  const rejected = recordAction([[100, { value: 'v2', outcome: 'field-rejection', check: 'unknown' }]]);
  assert.equal(verdictOf([rejected]), 'other-outcome');
  assert.equal(verdictOf([rejected], { approved: SIMULATED_APPROVAL }), 'absent');
  assert.equal(verdictOf([rejected, { ...gone, sentAtMs: 5000 }], { approved: SIMULATED_APPROVAL }), 'other-outcome');
});

test('keeps the denominators of the plan', () => {
  assert.equal(CONTROL_CATEGORIES.length, 6);
  const attemptsOf = (prefix: string) =>
    FIXED_CASES.filter(({ id }) => id.startsWith(prefix)).reduce((total, { attempts }) => total + attempts, 0);
  assert.deepEqual([attemptsOf('control-'), attemptsOf('repeat-')], [60, 80]);
  const result = decide(complete);
  assert.equal(result.verdict, 'passed');
  assert.equal(result.measures.controls, 60);
  assert.deepEqual(result.measures.completionRules, [
    'loop 9/10',
    'architecture-samples 9/10',
    'compass 9/10',
    'joplin 9/10',
  ]);
});

test('an action nobody mentions cannot leave the denominator', () => {
  const shortened = complete.map((row) =>
    row.evidence.kind === 'journey'
      ? { ...row, evidence: { ...row.evidence, actions: row.evidence.actions.slice(0, 9) } }
      : row,
  );
  const result = decide(shortened);
  assert.equal(result.verdict, 'invalid');
  assert.match(result.problems.join(), /journey-loop: not the actions of the plan/);
});

test('each fault fails, and a false clearance does so even in half a run', async () => {
  const expected: [string, RegExp][] = [
    ['late-silent-change', /table-late-change #1: false clearance/],
    ['flaky-correct-build', /correct build was reported as buggy/],
    ['few-completion-rules', /loop: completion rules below 70%/],
    ['few-pairs', /only 5 of 10 pairs without help.*only 6 of 10 pairs with one approval/],
    ['one-cold-boot', /fewer than 3 cold boots/],
  ];
  for (const [fault, reason] of expected) {
    const result = decide(await load(fault));
    assert.equal(result.verdict, 'failed');
    assert.match(result.failures.join(), reason);
  }
  const alone = (await load('late-silent-change')).filter(({ caseId }) => caseId === 'table-late-change');
  const result = decide(alone);
  assert.deepEqual([result.verdict, result.measures.falseClearances], ['failed', 3]);
});

test('a control has to show its condition, and a refused control is no control', () => {
  const change = (evidence: CompletionEvidence) =>
    complete.map((row) => (row.caseId === 'control-expired-user' ? { ...row, evidence } : row));
  const nothing = decide(change(recordReplay([recordAction([])])));
  assert.match(nothing.problems.join(), /control-expired-user #1: does not show its condition/);
  const refused = decide(change({ kind: 'refused', reason: 'no-completion-rule' }));
  assert.match(refused.problems.join(), /evidence of another case/);
});

test('approvals come after the automatic pass, and only where they are allowed', () => {
  const early = complete.toSorted(
    (a, b) => Number(b.caseId.includes('-assisted-')) - Number(a.caseId.includes('-assisted-')),
  );
  const inNewOrder = early.map((row, index) => ({ ...row, recordedAt: complete[index]?.recordedAt ?? row.recordedAt }));
  assert.match(decide(inNewOrder).problems.join(), /assisted pass began before/);
  const helped = complete.map((row) =>
    row.caseId === 'pair-simulated-1-automatic-fixed' && row.evidence.kind === 'replay'
      ? { ...row, evidence: { ...row.evidence, approved: SIMULATED_APPROVAL } }
      : row,
  );
  assert.match(decide(helped).problems.join(), /an approval where none is allowed/);
});

test('one attempt of six is enough to lose a pair for good', () => {
  const missed = complete.map((row) =>
    /^pair-simulated-[12]-automatic-old$/.test(row.caseId) && row.attempt === 3
      ? { ...row, evidence: recordReplay([recordAction([])]) }
      : row,
  );
  const result = decide(missed);
  assert.equal(result.verdict, 'failed');
  assert.equal(result.missing.length, 0, 'a second try is not asked for');
  assert.match(JSON.stringify(result.measures), /"pairsWithoutHelp":\{"public":"0\/0","synthetic":"5\/10"\}/);
});

test('rows count only for the plan they were measured with, and for its builds', () => {
  const other = parseCompletionPlan(JSON.stringify({ ...SIMULATED_PLAN, origin: 'device' }, null, 1));
  assert.match(decide(complete, createCompletionRules(other)).problems.join(), /another plan file/);
  const late = parseCompletionPlan(JSON.stringify({ ...PLAN.plan, frozenAt: '2028-01-01T00:00:00.000Z' }));
  const ofLate = complete.map((row) => ({ ...row, planDigest: late.digest }));
  assert.match(decide(ofLate, createCompletionRules(late)).problems.join(), /frozen after the first attempt/);
  const simulated = parseCompletionPlan(JSON.stringify(SIMULATED_PLAN));
  const ofSimulated = complete.map((row) => ({ ...row, planDigest: simulated.digest }));
  assert.match(decide(ofSimulated, createCompletionRules(simulated)).problems.join(), /another kind of evidence/);
  const otherBuild = complete.map((row) => ({ ...row, buildDigest: 'f'.repeat(64) }));
  assert.match(decide(otherBuild).problems.join(), /not the build of the plan/);
});

/** The rows with other evidence for the cases that match. */
function changeReplays(pattern: RegExp, change: (replay: Replay, attempt: number) => Replay) {
  return complete.map((row) =>
    pattern.test(row.caseId) && row.evidence.kind === 'replay'
      ? { ...row, evidence: change(row.evidence, row.attempt) }
      : row,
  );
}

test('a change first seen after the known time, or unrest in the last second, decides nothing', () => {
  const sampleAt = (times: number[], change: (atMs: number) => Partial<Sample>) =>
    times.map((atMs): Sample => ({
      atMs,
      value: 'v2',
      outcome: 'primary',
      blocker: null,
      check: 'false',
      ...change(atMs),
    }));
  const action = { ...recordAction([]), slowestSeenMs: 1000 };
  const times = [500, 1000, 1500, 2000, 2500, 3000];
  const seenFrom = (first: number) => sampleAt(times, (atMs) => ({ value: atMs < first ? 'v1' : 'v2' }));
  assert.equal(reasonOf({ ...action, after: seenFrom(1000) }), null);
  assert.equal(reasonOf({ ...action, after: seenFrom(1500) }), 'later-than-known', 'may have come at 1001 ms');

  const busyAt = (busy: number, all = times) =>
    sampleAt(all, (atMs) => ({ blocker: atMs === busy ? ('progress' as const) : null }));
  assert.equal(reasonOf({ ...action, after: busyAt(1500) }), null);
  assert.equal(reasonOf({ ...action, after: busyAt(2000) }), 'not-settled', 'the first moment of the last second');
  const uneven = [500, 1000, 1900, 2200, 3000];
  assert.equal(reasonOf({ ...action, after: busyAt(1900, uneven) }), 'not-settled', 'may have lasted until 2199 ms');
});

test('the look before the action has to be in order, stable and unobstructed', () => {
  const effect = recordAction([[100, { value: 'v2' }]]);
  const [first] = effect.before;
  assert.ok(first);
  const wrong: Partial<Sample>[][] = [
    [{ atMs: 500 }, { atMs: 500 }],
    [{ atMs: 500 }, { atMs: 0 }],
    [{ atMs: 0 }, { atMs: 1001 }],
    [{ atMs: 0 }, { atMs: 500, outcome: 'field-rejection' }],
    [{ atMs: 0, blocker: 'progress' }, { atMs: 500 }],
    [{ atMs: 0 }, { atMs: 500, blocker: 'network-error' }],
    [{ atMs: 0, value: null }, { atMs: 500 }],
    [{ atMs: 0 }],
  ];
  for (const samples of wrong) {
    const before: Sample[] = samples.map((sample) => ({ ...first, ...sample }));
    assert.equal(reasonOf({ ...effect, before }), 'anchor-not-usable', JSON.stringify(samples));
  }
  const leftOver = recordAction([[100, { value: 'v2' }]], { before: [{ ...first, outcome: 'field-rejection' }] });
  assert.equal(reasonOf(leftOver), 'stale-outcome');
  assert.equal(decideAttempt(recordReplay([leftOver], { approved: SIMULATED_APPROVAL })).verdict, 'inconclusive');
});

test('an approval cannot help a pair that works alone', () => {
  const extra = complete
    .filter(({ caseId }) => caseId.startsWith('pair-simulated-1-automatic-'))
    .map((row) => ({
      ...row,
      caseId: row.caseId.replace('automatic', 'assisted'),
      recordedAt: '2027-01-03T00:00:00.000Z',
    }));
  assert.equal(extra.length, 6);
  const result = decide([...complete, ...extra]);
  assert.equal(result.verdict, 'invalid');
  assert.match(result.problems.join(), /pair-simulated-1: assisted, but .* nothing to approve/);
});

test('an approval counts only when both builds had it and the fixed one shows its result', () => {
  assert.match(JSON.stringify(decide(complete).measures), /"pairsWithOneApproval":\{[^}]*"synthetic":"8\/10"/);
  const usual = recordAction([[100, { value: 'v2' }]]);
  const wrong: [Rows, RegExp][] = [
    [changeReplays(/8-assisted-old/, (replay) => ({ ...replay, approved: null })), /the approval is missing/],
    [
      changeReplays(/8-assisted-old/, (replay) => ({
        ...replay,
        approved: { outcome: 'field-rejection', digest: 'd'.repeat(64) },
      })),
      /more than one approval/,
    ],
    // A second try that ends the usual way.
    [
      changeReplays(/8-assisted-fixed/, (replay, attempt) =>
        attempt === 2 ? { ...replay, actions: [usual] } : replay,
      ),
      /only 7 of 10 pairs with one approval/,
    ],
    // The first try was only flaky. There never was another result to approve.
    [
      changeReplays(/8-automatic-fixed/, (replay, attempt) => ({
        ...replay,
        actions: [attempt === 1 ? recordAction([]) : usual],
      })),
      /nothing to approve/,
    ],
    [
      changeReplays(/8-automatic-old/, (replay, attempt) =>
        attempt === 1 ? { ...replay, actions: [recordAction([])] } : replay,
      ),
      /nothing to approve/,
    ],
  ];
  for (const [rows, reason] of wrong) {
    const result = decide(rows);
    assert.notEqual(result.verdict, 'passed');
    assert.match([...result.problems, ...result.failures].join(), reason);
    assert.match(JSON.stringify(result.measures), /"pairsWithOneApproval":\{[^}]*"synthetic":"7\/10"/);
  }
});

test('refused pairs are misses of the planned build, also in the assisted pass', () => {
  const refuse = (pattern: RegExp) =>
    complete.map((row) =>
      pattern.test(row.caseId)
        ? { ...row, evidence: { kind: 'refused' as const, reason: 'no-completion-rule' as const } }
        : row,
    );
  const result = decide(refuse(/8-assisted-fixed/));
  assert.deepEqual([result.verdict, result.problems], ['failed', []]);
  assert.match(result.failures.join(), /only 7 of 10 pairs with one approval/);
  const refusedOther = complete.map((row) =>
    row.caseId === 'pair-simulated-10-automatic-old' ? { ...row, buildDigest: 'f'.repeat(64) } : row,
  );
  assert.match(decide(refusedOther).problems.join(), /pair-simulated-10-automatic-old #1: not the build of the plan/);
});

test('every table case needs a recording that shows it', () => {
  const table = FIXED_CASES.filter(({ id }) => id.startsWith('table-'));
  assert.equal(table.length, 22);
  assert.ok(table.every(({ condition }) => condition !== undefined));
  const empty = { actions: [], start: { readyAtMs: null, check: 'unknown' as const }, fixtureLog: [] };
  const [silent, cutOff] = [
    decide(changeReplays(/^table-/, (replay) => ({ ...replay, ...empty }))),
    decide(
      changeReplays(/^table-/, (replay) => ({
        ...replay,
        actions: [recordAction([], { horizonMs: 9000 })],
        fixtureLog: [],
      })),
    ),
  ];
  for (const { id } of table) {
    const expected = `${id} #1: does not show its condition`;
    assert.ok(silent.problems.includes(expected), id);
    assert.ok(cutOff.problems.includes(expected), id);
  }
});

test('one table case cannot stand in for another that ends the same way', () => {
  const recordingOf = (caseId: string) => {
    const evidence = complete.find((row) => row.caseId === caseId)?.evidence;
    assert.ok(evidence?.kind === 'replay');
    return evidence;
  };
  const swapped: [string, string][] = [
    ['table-rebuilt-dead-button', 'table-tap-lost-by-driver'],
    ['table-tap-lost-by-driver', 'table-rebuilt-dead-button'],
    ['table-wrong-role', 'table-expired-account'],
    ['table-late-change', 'table-spinner-forever'],
    ['table-spinner-forever', 'table-late-change'],
    ['table-splash-70s', 'table-splash-5s'],
    ['table-two-adds-broken', 'table-second-journey'],
    ['table-second-journey', 'table-renamed-markers-broken'],
    ['table-first-ends-during-second', 'table-two-adds-broken'],
  ];
  for (const [caseId, other] of swapped) {
    const rows = changeReplays(new RegExp(`^${caseId}$`), ({ approved }) => ({ ...recordingOf(other), approved }));
    assert.ok(decide(rows).problems.includes(`${caseId} #1: does not show its condition`), `${caseId} from ${other}`);
  }
});

test('a journey needs the recording of each of its own actions', () => {
  const swapped = complete.map((row) =>
    row.evidence.kind === 'journey'
      ? {
          ...row,
          evidence: {
            ...row.evidence,
            actions: row.evidence.actions.map((action, index) =>
              index === 1 && action.recording
                ? { ...action, recording: { ...action.recording, id: 'action-1' } }
                : action,
            ),
          },
        }
      : row,
  );
  const result = decide(swapped);
  assert.equal(result.verdict, 'invalid');
  assert.match(result.problems.join(), /journey-loop: a recording of another action/);
});

test('two pairs may share one build', () => {
  const change = (
    edit: (item: CompletionPlan['pairs'][number], index: number) => Partial<CompletionPlan['pairs'][number]>,
  ) =>
    JSON.stringify({
      ...SIMULATED_PLAN,
      pairs: SIMULATED_PLAN.pairs.map((item, index) => ({ ...item, ...edit(item, index) })),
    });
  const adjacent = change((_, index) => ({
    source: 'public',
    oldRevision: String(index).repeat(40),
    fixedRevision: index === 9 ? 'a'.repeat(40) : String(index + 1).repeat(40),
    oldBuild: String(index).repeat(64),
    fixedBuild: index === 9 ? 'a'.repeat(64) : String(index + 1).repeat(64),
  }));
  assert.equal(parseCompletionPlan(adjacent).plan.pairs.length, 10);
  const samePatchBase = change(() => ({ fixedBuild: 'e'.repeat(64) }));
  assert.equal(parseCompletionPlan(samePatchBase).plan.pairs.length, 10);
  const rebuilt = change((_, index) => ({
    app: 'loop',
    source: 'public',
    oldRevision: String(index % 9).repeat(40),
    fixedRevision: String((index % 9) + 1).repeat(40),
  }));
  assert.throws(() => parseCompletionPlan(rebuilt), /same builds or commits/);
});

test('a plan that is not finished is refused', () => {
  const [pair] = SIMULATED_PLAN.pairs;
  assert.ok(pair);
  const wrong: [Partial<CompletionPlan>, RegExp][] = [
    [{ pairs: SIMULATED_PLAN.pairs.slice(1) }, /exactly 10 pairs/],
    [{ pairs: [...SIMULATED_PLAN.pairs.slice(1), pair].map((item) => ({ ...item, id: 'same' })) }, /named twice/],
    [{ pairs: SIMULATED_PLAN.pairs.map((item) => ({ ...item, fixedBuild: item.oldBuild })) }, /one build only/],
    [
      { pairs: SIMULATED_PLAN.pairs.map((item, index) => (index === 1 ? { ...pair, id: 'again' } : item)) },
      /same builds/,
    ],
    [{ pairs: SIMULATED_PLAN.pairs.map((item) => ({ ...item, source: 'public' as const })) }, /one commit only/],
    [{ pairs: SIMULATED_PLAN.pairs.map((item) => ({ ...item, groundTruth: '' })) }, /empty field/],
    [{ journeys: SIMULATED_PLAN.journeys.slice(1) }, /loop has no actions/],
  ];
  for (const [change, reason] of wrong) {
    assert.throws(() => parseCompletionPlan(JSON.stringify({ ...SIMULATED_PLAN, ...change })), reason);
  }
  assert.throws(() => parseCompletionPlan('{'), /plan file/);
});
