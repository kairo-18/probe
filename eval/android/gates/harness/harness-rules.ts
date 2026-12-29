// G6: can PI and OpenCode sit through a long restart, or give it up safely? Judged by the order and times of events
// that Probe's own side wrote down. Each harness needs one whole route: one long call, or a job with short waits.
import type { AttemptRow } from '../attempt-row.ts';
import { type GateRules, nameOf } from '../gate.ts';
import { findAttemptProblems } from './attempt-validity.ts';
import { EventLog } from './event-log.ts';
import {
  HARNESSES,
  type Harness,
  type HarnessEvidence,
  ROUTES,
  type Route,
  SCENARIOS,
  caseIdOf,
  isHarnessEvidence,
} from './harness-evidence.ts';
import { judgeAttempt } from './judge-attempt.ts';

type Row = AttemptRow<HarnessEvidence>;

export const HARNESS_RULES: GateRules<HarnessEvidence> = {
  gate: 'G6',
  setupKeys: ['os', 'host', 'node', 'pi', 'opencode'],
  isEvidence: isHarnessEvidence,
  planCases: (rows) =>
    HARNESSES.flatMap((harness) => {
      const isFallbackNeeded = !isRoutePassed(rows, harness, 'direct');
      const hasFallback = rows.some(({ caseId }) => caseId.startsWith(`${harness}-job-`));
      const routes = ROUTES.filter((route) => route === 'direct' || isFallbackNeeded || hasFallback);
      return routes.flatMap((route) =>
        SCENARIOS.map((scenario) => ({ id: caseIdOf(harness, route, scenario), attempts: 1 })),
      );
    }),
  score,
  notes: ['one attempt per case. The plan names no other number'],
};

function score(rows: Row[]) {
  // One finding ends a route for good. Two lost routes end the gate, whatever else is still missing.
  const stuck = HARNESSES.filter((harness) => ROUTES.every((route) => findingsOf(rows, harness, route).length > 0));
  const jobRows = rows.filter(({ caseId }) => caseId.includes('-job-'));
  return {
    failures: stuck.flatMap((harness) => [
      `${harness}: no route passed`,
      ...ROUTES.flatMap((route) => findingsOf(rows, harness, route)),
    ]),
    problems: rows.flatMap((row) => findAttemptProblems(row).map((reason) => `${nameOf(row)}: ${reason}`)),
    measures: {
      passedRoutes: Object.fromEntries(
        HARNESSES.map((harness) => [harness, ROUTES.filter((route) => isRoutePassed(rows, harness, route))]),
      ),
      findings: rows.flatMap(describeFindings),
      answerAfterMs: Object.fromEntries(rows.map((row) => [row.caseId, readAnswerTime(row.evidence)])),
      stopTookMs: Object.fromEntries(
        rows.filter(({ caseId }) => caseId.endsWith('-stop')).map((row) => [row.caseId, readStopTime(row.evidence)]),
      ),
      fallbackCost: {
        extraModelTurns: jobRows.reduce((total, { evidence }) => total + evidence.extraModelTurns, 0),
        tokens: jobRows.reduce((total, { evidence }) => total + evidence.tokensDuringHold, 0),
      },
    },
  };
}

function isRoutePassed(rows: Row[], harness: Harness, route: Route) {
  return SCENARIOS.every((scenario) => {
    const attempts = rows.filter(({ caseId }) => caseId === caseIdOf(harness, route, scenario));
    return (
      attempts.length === 1 &&
      attempts.every((row) => describeFindings(row).length + findAttemptProblems(row).length === 0)
    );
  });
}

/** Only of real attempts: a recording that shows no attempt makes the run invalid and does not fail a route. */
function findingsOf(rows: Row[], harness: Harness, route: Route) {
  return rows
    .filter((row) => row.caseId.startsWith(`${harness}-${route}-`) && findAttemptProblems(row).length === 0)
    .flatMap(describeFindings);
}

function describeFindings(row: Row) {
  return judgeAttempt(row.caseId, row.evidence).map((reason) => `${nameOf(row)}: ${reason}`);
}

function readAnswerTime({ events }: HarnessEvidence) {
  const log = new EventLog(events);
  const tookMs = log.toldAt() - log.time('restart-called');
  return Number.isFinite(tookMs) ? tookMs : null;
}

function readStopTime({ events }: HarnessEvidence) {
  const log = new EventLog(events);
  const tookMs = Math.max(log.time('restart-cancelled'), log.time('harness-ended')) - log.time('user-stopped');
  return Number.isFinite(tookMs) ? tookMs : null;
}
