import type { Finding, SessionDetail } from '../packages/contract/src/index.ts';
import type { Fixture } from './seeded-bugs.ts';

const PAGES = {
  market: ['/', '/checkout', '/review', '/orders'],
  skerry: [
    '/',
    '/sailings',
    '/book/passengers',
    '/book/vehicle',
    '/book/payment',
    '/book/confirmed',
    '/manage',
    '/timetable',
    '/fares',
    '/help',
  ],
};

/** The seeded bug a finding turned out to be: null = none of them, undefined = not verified, so not scored. */
export type Attribution = string | null | undefined;
export interface ScoredFinding {
  finding: Finding;
  bug: Attribution;
}

export interface RunConditions {
  fixture: Fixture;
  run: number;
  model: string;
  /** The testers saw the app without its seeded bugs. */
  clean: boolean;
  seconds: number;
  seededBugCount: number;
}

/** One row of the result file. The names are those of eval/baselines: keep them comparable. */
export function scoreRun(session: SessionDetail, scoredFindings: ScoredFinding[], conditions: RunConditions) {
  const { fixture, run, model, clean, seconds, seededBugCount } = conditions;
  const { events, testers } = session;
  const verified = scoredFindings.filter(({ bug }) => bug !== undefined);
  const attributedBugs = verified.map(({ bug }) => bug).filter((bug) => typeof bug === 'string');
  const foundBugs = new Set<string>(attributedBugs);
  const failedSteps = events.filter((step) => !step.ok);
  return {
    fixture,
    run,
    model,
    clean,
    endReason: session.endReason,
    review: session.review?.map((note) => note.text),
    testers: testers.map((tester) => ({
      name: tester.name,
      strategy: tester.strategy,
      status: tester.status,
      reason: tester.statusReason,
      steps: events.filter((step) => step.testerId === tester.id).length,
    })),
    seconds,
    steps: events.length,
    toolErrorRate: round(failedSteps.length / Math.max(1, events.length), 3),
    tokens: sumTokens(session),
    coverage: round(countVisitedPages(session, fixture) / PAGES[fixture].length, 2),
    recall: clean ? null : round(foundBugs.size / seededBugCount, 2),
    found: [...foundBugs].sort(),
    duplicates: attributedBugs.length - foundBugs.size,
    duplicateRate: verified.length ? round((attributedBugs.length - foundBugs.size) / verified.length, 2) : null,
    precision: verified.length ? round(attributedBugs.length / verified.length, 2) : null,
    findings: scoredFindings.map(({ finding, bug }) => ({
      label: finding.label,
      title: finding.title,
      severity: finding.severity,
      verification: finding.verification,
      runs: finding.runsText,
      note: finding.verificationNote,
      bug,
      checks: finding.repro.checks,
      actions: finding.repro.actions,
    })),
  };
}

function countVisitedPages({ events }: SessionDetail, fixture: Fixture) {
  const visited = new Set(events.map((step) => step.path.replace(/\?.*$/, '').replace(/^\/manage\/.+/, '/manage')));
  return PAGES[fixture].filter((page) => visited.has(page)).length;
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
