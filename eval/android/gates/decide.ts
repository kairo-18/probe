// The verdict over the attempts of one gate. It takes the latest run as a whole. Nothing is repaired, picked or carried
// over from another run, and nothing simulated, incomplete or unreviewed can pass.
import { isDeepStrictEqual } from 'node:util';
import type { AttemptRow } from './attempt-row.ts';
import { type GateRules, nameOf } from './gate.ts';
import type { Prerequisite } from './prerequisite.ts';

export interface Context {
  /** Of the tools as they are now. */
  toolDigest: string;
  reviewedCollectors: string[];
  prerequisite: Prerequisite | null;
}

export function decideGate<Evidence>(rules: GateRules<Evidence>, rows: AttemptRow<Evidence>[], context: Context) {
  const run = latestRun(rows);
  const result = evaluateRun(rules, rows, run);
  const problems = [...findSeriesProblems(rows), ...result.problems];
  const blockers = findBlockers(rules, rows, run, context);
  const isOpen = result.missing.length > 0 || blockers.length > 0;
  const { failures, missing, measures } = result;
  const verdict = failures.length > 0 ? 'failed' : problems.length > 0 ? 'invalid' : isOpen ? 'pending' : 'passed';
  return {
    gate: rules.gate,
    verdict,
    origin: rows.find((row) => row.run === run)?.origin ?? null,
    run,
    /** Says that the numbers are fine, not that the gate is. */
    meetsThresholds: failures.length + problems.length + missing.length === 0,
    attempts: rows.filter((row) => row.run === run).length,
    measures,
    failures,
    problems,
    missing,
    blockers,
    notes: rules.notes ?? [],
    earlierRuns: listEarlierRuns(rules, rows, run),
  };
}

function evaluateRun<Evidence>(rules: GateRules<Evidence>, rows: AttemptRow<Evidence>[], run: number) {
  const ofRun = rows.filter((row) => row.run === run);
  const planned = rules.planCases(ofRun);
  const missing = planned.flatMap(({ id, attempts }) => {
    const found = new Set(ofRun.filter(({ caseId }) => caseId === id).map(({ attempt }) => attempt));
    const count = Array.from({ length: attempts }, (_, index) => index + 1).filter((item) => !found.has(item)).length;
    return count === 0 ? [] : [`${id}: ${count} of ${attempts} attempts missing`];
  });
  const structural = findRunProblems(rules, ofRun);
  const score = rules.score(ofRun, missing.length === 0 && structural.length === 0);
  const problems = [...new Set([...structural, ...score.problems])];
  return { missing, problems, failures: score.failures, measures: score.measures };
}

function latestRun(rows: AttemptRow[]) {
  return Math.max(0, ...rows.map(({ run }) => run));
}

function findSeriesProblems(rows: AttemptRow[]) {
  const runs = [...new Set(rows.map(({ run }) => run))];
  const isInOrder = rows.every(({ run, recordedAt }, index) => {
    const previous = rows[index - 1];
    return !previous || (run >= previous.run && Date.parse(recordedAt) >= Date.parse(previous.recordedAt));
  });
  return [
    ...(runs.every((run, index) => run === index + 1) ? [] : ['a run is missing from the file']),
    ...(isInOrder ? [] : ['the rows are not in the order they were recorded']),
  ];
}

function findRunProblems<Evidence>(rules: GateRules<Evidence>, rows: AttemptRow<Evidence>[]) {
  const [first] = rows;
  if (!first) return ['the run has no rows'];
  const planned = new Map(rules.planCases(rows).map(({ id, attempts }) => [id, attempts]));
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const row of rows) {
    const attempts = planned.get(row.caseId);
    // Not repeated in the message: nobody checked what an unknown name holds.
    if (attempts === undefined) problems.push('a case that is not planned');
    else if (row.attempt > attempts) problems.push(`${row.caseId}: more attempts than planned`);
    else if (seen.has(nameOf(row))) problems.push(`${nameOf(row)}: recorded twice`);
    seen.add(nameOf(row));
    if (!isDeepStrictEqual(identityOf(row), identityOf(first))) problems.push('measured with more than one setup');
  }
  const names = Object.keys(first.setup).sort();
  if (!isDeepStrictEqual(names, [...rules.setupKeys].sort())) problems.push('the setup is incomplete or has more');
  return [...problems, ...findPlanProblems(rules, first)];
}

function identityOf({ origin, probeRevision, toolDigest, collectorDigest, planDigest, setup }: AttemptRow) {
  return { origin, probeRevision, toolDigest, collectorDigest, planDigest, setup };
}

function findPlanProblems({ plan }: Pick<GateRules<unknown>, 'plan'>, first: AttemptRow) {
  if (!plan) return first.planDigest === null ? [] : ['names a plan file, but the gate has none'];
  return [
    ...(first.planDigest === plan.digest ? [] : ['measured with another plan file']),
    ...(first.origin === plan.origin ? [] : ['the plan file is for another kind of evidence']),
    ...(Date.parse(plan.frozenAt) < Date.parse(first.recordedAt)
      ? []
      : ['the plan was frozen after the first attempt']),
  ];
}

function findBlockers<Evidence>(
  rules: GateRules<Evidence>,
  rows: AttemptRow<Evidence>[],
  run: number,
  { toolDigest, reviewedCollectors, prerequisite }: Context,
) {
  const first = rows.find((row) => row.run === run);
  if (!first) return [];
  const isSameSubject = (row: AttemptRow) =>
    row.toolDigest === first.toolDigest &&
    row.collectorDigest === first.collectorDigest &&
    row.probeRevision.split('-')[0] === first.probeRevision.split('-')[0] &&
    isDeepStrictEqual(row.setup, first.setup);
  // Otherwise the better of two runs could be picked by repeating until one passes.
  const hasFailedBefore = listEarlierRuns(rules, rows, run).some(
    (earlier) => earlier.failures > 0 && rows.some((row) => row.run === earlier.run && isSameSubject(row)),
  );
  return [
    ...(first.origin === 'simulated' ? ['simulated evidence cannot pass a gate'] : []),
    ...(reviewedCollectors.includes(first.collectorDigest)
      ? []
      : [`no reviewed collector for ${rules.gate} made this`]),
    ...(first.toolDigest === toolDigest ? [] : ['the tools have changed since this run']),
    ...(hasFailedBefore ? ['an earlier run of the same tools and setup failed'] : []),
    ...findPrerequisiteBlockers(first, prerequisite),
  ];
}

function findPrerequisiteBlockers(first: AttemptRow, prerequisite: Prerequisite | null) {
  if (!prerequisite?.isPassed) return ['G1 has not passed'];
  const isSameSetup = Object.entries(first.setup).every(
    ([key, text]) => prerequisite.setup[key] === undefined || prerequisite.setup[key] === text,
  );
  const isLater = Date.parse(first.recordedAt) > Date.parse(prerequisite.finishedAt);
  return [...(isSameSetup ? [] : ['G1 passed on another setup']), ...(isLater ? [] : ['older than the pass of G1'])];
}

/** Not part of the numbers, but shown with them: a run that failed before must stay visible. */
function listEarlierRuns<Evidence>(rules: GateRules<Evidence>, rows: AttemptRow<Evidence>[], latest: number) {
  const runs = [...new Set(rows.map(({ run }) => run))].filter((run) => run < latest);
  return runs.map((run) => {
    const { failures, problems, missing } = evaluateRun(rules, rows, run);
    return { run, failures: failures.length, problems: problems.length, missing: missing.length };
  });
}
