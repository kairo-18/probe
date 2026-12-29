// G3: can the engine tell when ordinary apps are done, without ever calling a bug fixed that is still there?
import type { AttemptRow } from '../attempt-row.ts';
import { type GateRules, failIf, nameOf } from '../gate.ts';
import { type TypeOf, eitherOf, isLabel, listOf, oneOf, orNull, shape } from '../shape.ts';
import { FIXED_CASES, type ReplayCase } from './completion-cases.ts';
import type { CompletionPlan } from './completion-plan.ts';
import { hasValidRule } from './completion-rule.ts';
import { type AttemptVerdict, decideAttempt, isReplay } from './replay-attempt.ts';
import { showsCondition } from './shown-condition.ts';
import { type Action, isAction } from './timeline.ts';

const REPLAYS_PER_BUILD = 3;
const MIN_RULE_SHARE = 0.7;
const MIN_PAIRS_AUTOMATIC = 6;
const MIN_PAIRS_ASSISTED = 8;

const isRefusal = shape({
  kind: oneOf('refused'),
  reason: oneOf('no-durable-locator', 'no-completion-rule', 'tree-does-not-show-it', 'needs-an-unsupported-action'),
});
const isJourney = shape({
  kind: oneOf('journey'),
  actions: listOf(
    // Refused actions have no recording and stay in the denominator.
    shape({ id: isLabel, refused: orNull(oneOf('unsupported', 'blocked')), recording: orNull(isAction) }),
    200,
  ),
});
const isEvidence = eitherOf(isReplay, eitherOf(isRefusal, isJourney));
export type CompletionEvidence = TypeOf<typeof isEvidence>;
type Row = AttemptRow<CompletionEvidence>;

interface PairCase extends ReplayCase {
  pairId: string;
  pass: 'automatic' | 'assisted';
  build: string;
}

export function createCompletionRules({ plan, digest }: { plan: CompletionPlan; digest: string }) {
  const pairCases = listPairCases(plan);
  const rules: GateRules<CompletionEvidence> = {
    gate: 'G3',
    setupKeys: ['os', 'host', 'node', 'emulator', 'image', 'platformTools', 'appium', 'uiautomator2'],
    isEvidence,
    plan: { digest, frozenAt: plan.frozenAt, origin: plan.origin },
    planCases: (rows) => [
      ...plan.journeys.map(({ id }) => ({ id: `journey-${id}`, attempts: 1 })),
      ...FIXED_CASES,
      // Anything else that the automatic pass left open is a miss. Trying it once more cannot make it a success.
      ...pairCases.filter(({ pairId, pass }) => pass === 'automatic' || needsApproval(pairCases, rows, pairId)),
    ],
    score: (rows, isComplete) => score({ plan, pairCases, rows, isComplete }),
    notes: ['none detected in 60 controls is compatible with a true rate of about 5%'],
  };
  return rules;
}

function listPairCases({ pairs }: CompletionPlan): PairCase[] {
  return pairs.flatMap(({ id, oldBuild, fixedBuild }) =>
    (['automatic', 'assisted'] as const).flatMap((pass): PairCase[] => {
      const shared = { attempts: REPLAYS_PER_BUILD, pairId: id, pass };
      return [
        { ...shared, id: `pair-${id}-${pass}-old`, build: oldBuild, truth: 'defect', expected: ['reproduced'] },
        { ...shared, id: `pair-${id}-${pass}-fixed`, build: fixedBuild, truth: 'correct', expected: ['absent'] },
      ];
    }),
  );
}

interface Input {
  plan: CompletionPlan;
  pairCases: PairCase[];
  rows: Row[];
  isComplete: boolean;
}

function score({ plan, pairCases, rows, isComplete }: Input) {
  const replayCases = new Map<string, ReplayCase | PairCase>(
    [...FIXED_CASES, ...pairCases].map((item) => [item.id, item]),
  );
  const judged = rows.flatMap((row) => {
    const planned = replayCases.get(row.caseId);
    return planned ? [judgeReplay(row, planned)] : [];
  });
  const coverage = measureCoverage(plan, rows);
  const automatic = plan.pairs.filter(({ id }) => isPairSolved(pairCases, rows, id, 'automatic'));
  const assisted = plan.pairs.filter(
    (pair) => automatic.includes(pair) || isRescuedByApproval(pairCases, rows, pair.id),
  );
  const thresholds = [
    ...coverage.flatMap(({ app, share }) => failIf(share < MIN_RULE_SHARE, `${app}: completion rules below 70%`)),
    ...failIf(automatic.length < MIN_PAIRS_AUTOMATIC, `only ${automatic.length} of 10 pairs without help`),
    ...failIf(assisted.length < MIN_PAIRS_ASSISTED, `only ${assisted.length} of 10 pairs with one approval`),
    ...findBootFailures(rows),
  ];
  return {
    failures: [...judged.flatMap(({ failures }) => failures), ...(isComplete ? thresholds : [])],
    problems: [
      ...judged.flatMap(({ problems }) => problems),
      ...findJourneyProblems(plan, rows),
      ...findOrderProblems(pairCases, rows),
      ...plan.pairs.flatMap(({ id }) => findApprovalProblems(pairCases, rows, id)),
    ],
    measures: {
      completionRules: coverage.map(({ app, valid, intended }) => `${app} ${valid}/${intended}`),
      ...countPairs(plan, automatic, assisted),
      falseClearances: judged.filter(({ isFalseClearance }) => isFalseClearance).length,
      falseReports: judged.filter(({ isFalseReport }) => isFalseReport).length,
      controls: judged.filter(({ planned }) => planned.id.startsWith('control-')).length,
      replays: judged.length,
    },
  };
}

function countPairs({ pairs }: CompletionPlan, automatic: CompletionPlan['pairs'], assisted: CompletionPlan['pairs']) {
  const countOf = (solved: CompletionPlan['pairs'], source: 'public' | 'synthetic') =>
    `${solved.filter((pair) => pair.source === source).length}/${pairs.filter((pair) => pair.source === source).length}`;
  return {
    pairsWithoutHelp: { public: countOf(automatic, 'public'), synthetic: countOf(automatic, 'synthetic') },
    pairsWithOneApproval: { public: countOf(assisted, 'public'), synthetic: countOf(assisted, 'synthetic') },
  };
}

function verdictOf({ evidence }: Row): AttemptVerdict {
  if (evidence.kind === 'replay') return decideAttempt(evidence);
  const reason = evidence.kind === 'refused' ? evidence.reason : 'not-a-replay';
  return { verdict: 'inconclusive', reason, hasAlternative: false };
}

function judgeReplay(row: Row, planned: ReplayCase | PairCase) {
  const { verdict, reason } = verdictOf(row);
  const isFalseClearance = verdict === 'absent' && planned.truth === 'defect';
  const isFalseReport = verdict === 'reproduced' && planned.truth === 'correct';
  // A pair may be missed: that is what its threshold counts. A fixed case may not.
  const isMiss = !('pairId' in planned) && !planned.expected.includes(verdict);
  const failures = [
    ...failIf(isFalseClearance, 'false clearance'),
    ...failIf(isFalseReport, 'a correct build was reported as buggy'),
    ...failIf(isMiss && !isFalseClearance && !isFalseReport, `${verdict} (${reason ?? 'complete'}) is not expected`),
  ];
  const problems = findReplayProblems(row, planned);
  const label = (text: string) => `${nameOf(row)}: ${text}`;
  return { planned, isFalseClearance, isFalseReport, failures: failures.map(label), problems: problems.map(label) };
}

function findReplayProblems({ evidence, buildDigest }: Row, planned: ReplayCase | PairCase) {
  const isPair = 'pairId' in planned;
  const isOtherBuild = isPair && buildDigest !== planned.build;
  if (evidence.kind !== 'replay') {
    // A refused pair is a miss. A refused control or table case was not measured.
    const isOtherCase = !isPair || evidence.kind === 'journey';
    return [...failIf(isOtherCase, 'evidence of another case'), ...failIf(isOtherBuild, 'not the build of the plan')];
  }
  const mayApprove = isPair ? planned.pass === 'assisted' : planned.approved !== undefined;
  return [
    ...failIf(evidence.approved !== null && !mayApprove, 'an approval where none is allowed'),
    ...failIf(mayApprove && evidence.approved === null, 'the approval is missing'),
    ...failIf(isOtherBuild, 'not the build of the plan'),
    ...failIf(!isPair && buildDigest === null, 'names no build'),
    ...failIf(
      planned.condition !== undefined && !showsCondition(planned.condition, evidence),
      'does not show its condition',
    ),
  ];
}

function isPairSolved(pairCases: PairCase[], rows: Row[], pairId: string, pass: PairCase['pass']) {
  const [old, fixed] = replaysOf(pairCases, rows, pairId, pass);
  return isEach(old, ({ verdict }) => verdict === 'reproduced') && isEach(fixed, ({ verdict }) => verdict === 'absent');
}

/** The old build reproduced each time, and the fixed one gave each time a result that only a developer can judge. */
function needsApproval(pairCases: PairCase[], rows: Row[], pairId: string) {
  const [old, fixed] = replaysOf(pairCases, rows, pairId, 'automatic');
  return isEach(old, ({ verdict }) => verdict === 'reproduced') && isEach(fixed, (attempt) => attempt.hasAlternative);
}

/** The approved result itself has to be there again on the fixed build. The usual one would only be a second try. */
function isRescuedByApproval(pairCases: PairCase[], rows: Row[], pairId: string) {
  const [, fixed] = replaysOf(pairCases, rows, pairId, 'assisted');
  return (
    needsApproval(pairCases, rows, pairId) &&
    findApprovalProblems(pairCases, rows, pairId).length === 0 &&
    isPairSolved(pairCases, rows, pairId, 'assisted') &&
    isEach(fixed, ({ hasAlternative }) => hasAlternative)
  );
}

function replaysOf(pairCases: PairCase[], rows: Row[], pairId: string, pass: PairCase['pass']) {
  const verdictsOf = (truth: PairCase['truth']) => {
    const planned = pairCases.find((item) => item.pairId === pairId && item.pass === pass && item.truth === truth);
    return rows.filter(({ caseId }) => caseId === planned?.id).map(verdictOf);
  };
  return [verdictsOf('defect'), verdictsOf('correct')] as const;
}

function isEach(attempts: AttemptVerdict[], isExpected: (attempt: AttemptVerdict) => boolean) {
  return attempts.length === REPLAYS_PER_BUILD && attempts.every(isExpected);
}

/** One approval for the pair, given before its assisted replays and used on both builds. */
function findApprovalProblems(pairCases: PairCase[], rows: Row[], pairId: string) {
  const isAssisted = (caseId: string) =>
    pairCases.some((item) => item.id === caseId && item.pairId === pairId && item.pass === 'assisted');
  const assisted = rows.filter(({ caseId }) => isAssisted(caseId));
  const approvals = assisted.flatMap(({ evidence }) =>
    evidence.kind === 'replay' ? [evidence.approved?.digest ?? null] : [],
  );
  const hasNothingToApprove = assisted.length > 0 && !needsApproval(pairCases, rows, pairId);
  return [
    ...failIf(hasNothingToApprove, `pair-${pairId}: assisted, but the automatic pass left nothing to approve`),
    ...failIf(new Set(approvals).size > 1, `pair-${pairId}: more than one approval`),
  ];
}

function measureCoverage({ journeys }: CompletionPlan, rows: Row[]) {
  const apps = [...new Set(journeys.map(({ app }) => app))];
  return apps.map((app) => {
    const ofApp = journeys.filter((journey) => journey.app === app);
    const recordings = ofApp.flatMap((journey) => recordingsOf(rows, journey.id));
    const valid = recordings.filter((recording) => recording !== null && hasValidRule(recording)).length;
    const intended = ofApp.reduce((total, { actions }) => total + actions.length, 0);
    return { app, valid, intended, share: valid / intended };
  });
}

function recordingsOf(rows: Row[], journeyId: string): (Action | null)[] {
  const evidence = rows.find(({ caseId }) => caseId === `journey-${journeyId}`)?.evidence;
  return evidence?.kind === 'journey' ? evidence.actions.map(({ recording }) => recording) : [];
}

/** Every intended action once, in the order of the plan. An action nobody mentions would shrink the denominator. */
function findJourneyProblems({ journeys }: CompletionPlan, rows: Row[]) {
  return journeys.flatMap(({ id, actions }) => {
    const row = rows.find(({ caseId }) => caseId === `journey-${id}`);
    if (!row) return [];
    if (row.evidence.kind !== 'journey') return [`journey-${id}: evidence of another case`];
    const recorded = row.evidence.actions;
    const isWhole =
      recorded.length === actions.length && recorded.every((action, index) => action.id === actions[index]);
    const isOwn = recorded.every((action) => action.recording === null || action.recording.id === action.id);
    const isConsistent = recorded.every(({ refused, recording }) => (refused === null) === (recording !== null));
    return [
      ...failIf(!isWhole, `journey-${id}: not the actions of the plan`),
      ...failIf(!isConsistent, `journey-${id}: an action without a recording or a reason`),
      ...failIf(!isOwn, `journey-${id}: a recording of another action`),
      ...failIf(row.buildDigest === null, `journey-${id}: names no build`),
    ];
  });
}

/** The automatic pass has to be over before anyone approves anything. */
function findOrderProblems(pairCases: PairCase[], rows: Row[]) {
  const timesOf = (pass: PairCase['pass']) =>
    rows
      .filter(({ caseId }) => pairCases.some((item) => item.id === caseId && item.pass === pass))
      .map(({ recordedAt }) => Date.parse(recordedAt));
  const [automatic, assisted] = [timesOf('automatic'), timesOf('assisted')];
  const isInOrder = Math.max(...automatic, 0) < Math.min(...assisted, Infinity);
  return failIf(!isInOrder, 'the assisted pass began before the automatic one ended');
}

function findBootFailures(rows: Row[]) {
  return FIXED_CASES.flatMap(({ id, minColdBoots = 0 }) => {
    const boots = rows.flatMap(({ caseId, evidence }) =>
      caseId === id && evidence.kind === 'replay' ? [evidence.coldBoot] : [],
    );
    return failIf(new Set(boots).size < minColdBoots, `${id}: fewer than ${minColdBoots} cold boots`);
  });
}
