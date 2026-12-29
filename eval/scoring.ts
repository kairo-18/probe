import type { Finding, SessionDetail } from '../packages/contract/src/index.ts';
import type { Attribution, Benchmark } from './benchmark.ts';
import { divideSession, timeFirstBug } from './first-bug-timing.ts';

export interface ScoredFinding {
  finding: Finding;
  /** Undefined = not verified, or verified on the clean app: not matched with a known bug. */
  attribution?: Attribution;
}

export interface RunConditions {
  benchmark: Benchmark;
  run: number;
  model: string;
  /** The testers saw the app without its bugs. */
  clean: boolean;
  seconds: number;
  /** Counts as the time of a run that verified no functional bug. */
  limitSeconds: number;
}

/** One row of the result file. The names are those of eval/baselines: keep them comparable. */
export function scoreRun(session: SessionDetail, scoredFindings: ScoredFinding[], conditions: RunConditions) {
  const { benchmark, run, model, clean, seconds, limitSeconds } = conditions;
  const { events, testers } = session;
  const verified = scoredFindings.filter(({ finding }) => finding.verification === 'Verified');
  const known = verified.filter(({ attribution }) => attribution?.bug);
  const counted = known.filter(({ attribution }) => attribution!.counts);
  const foundBugs = distinctBugs(counted);
  const firstBug = timeFirstBug(
    session,
    counted.map(({ finding }) => finding),
  );
  const failedSteps = events.filter((step) => !step.ok);
  return {
    fixture: benchmark.name,
    run,
    model,
    clean,
    sessionId: session.id,
    startedAt: new Date(session.createdAt).toISOString(),
    endReason: session.endReason,
    ...benchmark.inspectRun?.(session),
    review: session.review?.map((note) => note.text),
    testers: testers.map((tester) => ({
      name: tester.name,
      strategy: tester.strategy,
      status: tester.status,
      reason: tester.statusReason,
      steps: events.filter((step) => step.testerId === tester.id).length,
    })),
    seconds,
    secondsToFirstFunctionalBug: clean ? null : (firstBug?.seconds ?? limitSeconds),
    firstFunctionalBug: firstBug,
    timeSpent: divideSession(session),
    steps: events.length,
    toolErrorRate: round(failedSteps.length / Math.max(1, events.length), 3),
    tokens: sumTokens(session),
    coverage: round(countVisitedPages(session, benchmark) / benchmark.pages.length, 2),
    recall: clean ? null : round(foundBugs.length / benchmark.bugCount, 2),
    found: foundBugs,
    listedButNotCounted: distinctBugs(known.filter(({ attribution }) => !attribution!.counts)),
    duplicates: known.length - distinctBugs(known).length,
    duplicateRate: verified.length ? round((known.length - distinctBugs(known).length) / verified.length, 2) : null,
    precision: verified.length ? round(known.length / verified.length, 2) : null,
    findings: scoredFindings.map((scored) => describeFinding(scored, session.createdAt)),
  };
}

/** Everything needed to check by hand what the finding is. */
function describeFinding({ finding, attribution }: ScoredFinding, launchedAt: number) {
  return {
    label: finding.label,
    title: finding.title,
    severity: finding.severity,
    verification: finding.verification,
    runs: finding.runsText,
    note: finding.verificationNote,
    reportedAfterSeconds: round((finding.createdAt - launchedAt) / 1000, 1),
    verifiedAfterSeconds: finding.verifiedAt ? round((finding.verifiedAt - launchedAt) / 1000, 1) : null,
    ...attribution,
    path: finding.path,
    expected: finding.expected,
    actual: finding.actual,
    checks: finding.repro.checks,
    actions: finding.repro.actions,
  };
}

function distinctBugs(findings: ScoredFinding[]) {
  return [...new Set(findings.map(({ attribution }) => attribution!.bug!))].sort();
}

function countVisitedPages({ events }: SessionDetail, { pages, toPage }: Benchmark) {
  const visited = new Set(events.map((step) => toPage(step.path)));
  return pages.filter((page) => visited.has(page)).length;
}

function sumTokens({ testers }: SessionDetail) {
  const total = { input: 0, output: 0 };
  for (const { usage } of testers) {
    total.input += usage.inputTokens + usage.cacheReadTokens;
    total.output += usage.outputTokens;
  }
  return total;
}

function round(value: number, digits: number) {
  return Number(value.toFixed(digits));
}

/** One line per step, to read what the testers did. */
export function describeSteps({ events, testers }: SessionDetail) {
  return events
    .map((step) => {
      const { name } = testers.find((tester) => tester.id === step.testerId)!;
      const seconds = (step.t / 1000).toFixed(0);
      return `${name} ${step.k} ${seconds}s ${step.ok ? '' : 'FAIL '}${step.verb} | ${step.target} | ${step.detail}`;
    })
    .join('\n');
}
