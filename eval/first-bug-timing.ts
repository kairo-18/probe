import type { Finding, NetworkEntry, ProbeEvent, SessionDetail } from '../packages/contract/src/index.ts';

/** Seconds, one part after the other: together they are the time from launch to the verdict. */
export interface TimeBreakdown {
  /** Launch until the first prompt: harness detection, browser, model session. */
  startup: number;
  /** Between two tool calls, and before the first: the model reads, thinks and answers. */
  modelTurns: number;
  /** Tool calls without the time in which a request was under way: acting, settling, snapshot, screenshot. */
  browserActions: number;
  /** Tool calls while a request of the page was under way. */
  network: number;
  /** From the accepted report to the verdict: waiting for a free place, and all replays. */
  verification: number;
}

export interface FirstBugTiming {
  seconds: number;
  finding: string;
  tester: string;
  steps: number;
  breakdown: TimeBreakdown;
}

interface Interval {
  start: number;
  end: number;
}

/** How long the first of these findings took to be verified, and where that time went, on the clock of its tester. */
export function timeFirstBug(session: SessionDetail, findings: Finding[]): FirstBugTiming | null {
  const [first] = findings
    .filter((finding) => finding.verifiedAt)
    .sort((one, other) => one.verifiedAt! - other.verifiedAt!);
  if (!first) return null;

  const testerStartedAt = first.createdAt - first.t;
  const steps = session.events.filter((step) => step.testerId === first.testerId && step.k <= first.k);
  const requests = session.network.filter((request) => request.testerId === first.testerId);
  const reportedAt = steps.at(-1)!.t;
  const { modelTurns, browserActions, network } = divideSteps(steps, requests);
  return {
    seconds: toSeconds(first.verifiedAt! - session.createdAt),
    finding: first.label,
    tester: first.testerName,
    steps: steps.length,
    breakdown: {
      startup: toSeconds(testerStartedAt - session.createdAt),
      modelTurns: toSeconds(modelTurns),
      browserActions: toSeconds(browserActions),
      network: toSeconds(network),
      verification: toSeconds(first.verifiedAt! - testerStartedAt - reportedAt),
    },
  };
}

/** Where all testers together spent the session, in tester seconds. */
export function divideSession({ events, network, testers }: SessionDetail) {
  const total = { modelTurns: 0, browserActions: 0, network: 0 };
  for (const { id } of testers) {
    const isOwn = (entry: { testerId: string }) => entry.testerId === id;
    const part = divideSteps(events.filter(isOwn), network.filter(isOwn));
    total.modelTurns += part.modelTurns;
    total.browserActions += part.browserActions;
    total.network += part.network;
  }
  return {
    modelTurns: toSeconds(total.modelTurns),
    browserActions: toSeconds(total.browserActions),
    network: toSeconds(total.network),
  };
}

function divideSteps(steps: ProbeEvent[], requests: NetworkEntry[]) {
  const requestTimes = requests.map(({ t, durationMs }) => ({ start: t - durationMs, end: t }));
  const total = { modelTurns: 0, browserActions: 0, network: 0 };
  let previousEnd = 0;
  for (const { t, tool } of steps) {
    // A remark that came with an action is stored as a step of its own, inside the call.
    const start = Math.max(previousEnd, t - tool.durationMs);
    const network = measureUnion(requestTimes, { start, end: t });
    total.modelTurns += start - previousEnd;
    total.network += network;
    total.browserActions += t - start - network;
    previousEnd = t;
  }
  return total;
}

/** How much of the window is covered by at least one interval. */
function measureUnion(intervals: Interval[], window: Interval) {
  const clipped = intervals
    .map(({ start, end }) => ({ start: Math.max(start, window.start), end: Math.min(end, window.end) }))
    .filter(({ start, end }) => end > start)
    .sort((one, other) => one.start - other.start);
  let covered = 0;
  let coveredUntil = window.start;
  for (const { start, end } of clipped) {
    covered += Math.max(0, end - Math.max(start, coveredUntil));
    coveredUntil = Math.max(coveredUntil, end);
  }
  return covered;
}

function toSeconds(milliseconds: number) {
  return Number((milliseconds / 1000).toFixed(1));
}
