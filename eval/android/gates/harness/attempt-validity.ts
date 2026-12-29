// Is this the recording of a real attempt at its case? A failed attempt sends a harness to the other route, so one that
// was never made must not count as failed either. Everything here makes the evidence invalid and says nothing about
// the harness.
import type { AttemptRow } from '../attempt-row.ts';
import { failIf } from '../gate.ts';
import { EventLog } from './event-log.ts';
import {
  DEADLINE_MS,
  type HarnessEvidence,
  MIN_HOLD_MS,
  QUIT_BUDGET_MS,
  type Route,
  SHORT_CALL_MS,
  type Scenario,
  TOOL_TIMEOUT_MS,
  readCaseId,
} from './harness-evidence.ts';

export function findAttemptProblems({ caseId, evidence, origin }: AttemptRow<HarnessEvidence>): string[] {
  const planned = readCaseId(caseId);
  if (!planned) return [];
  const { events, clock, plannedHoldMs } = evidence;
  const log = new EventLog(events);
  const isInOrder = events.every(({ atMs }, index) => index === 0 || atMs >= (events[index - 1]?.atMs ?? 0));
  // A harness that gave up is a real result, whatever could no longer happen after it.
  const hasGivenUp = log.count('harness-timeout') > 0;
  return [
    ...failIf(!isInOrder, 'the events are not in order'),
    ...failIf((clock === 'virtual') !== (origin === 'simulated'), 'the clock does not fit the kind of evidence'),
    ...failIf(plannedHoldMs < MIN_HOLD_MS[planned.scenario], 'the restart was planned too short for this case'),
    ...failIf(log.count('restart-called') === 0, 'no restart was asked for'),
    ...findTimeoutProblems(planned.route, evidence),
    ...findNameProblems(planned.route, log),
    ...findEndProblems(planned.scenario, log, hasGivenUp),
    ...failIf(isTooShort(log, evidence), 'the restart was shorter than planned'),
    ...(hasGivenUp ? [] : findUserProblems(planned.scenario, log, evidence)),
  ];
}

/** Without the timeout of the plan, a harness that gives up shows only that nobody set it. */
function findTimeoutProblems(route: Route, { toolTimeoutMs }: HarnessEvidence) {
  return route === 'direct'
    ? failIf(toolTimeoutMs !== TOOL_TIMEOUT_MS, 'not measured with the timeout of 240 s')
    : failIf(toolTimeoutMs < SHORT_CALL_MS, 'the tool timeout is not set, or shorter than a wait may take');
}

function findNameProblems(route: Route, log: EventLog) {
  const called = log.all('restart-called', 'wait-called');
  const ended = log.all('restart-answered', 'wait-answered', 'harness-timeout');
  // Whether they came in the right order is a finding about the harness.
  const isOwn = ended.every((end) => called.some(({ callId }) => callId === end.callId));
  const named = [...log.all('restart-answered'), ...log.all('wait-called', 'wait-answered')];
  return [
    ...failIf(
      called.some(({ callId }) => callId === null),
      'a call without its number',
    ),
    ...failIf(!isOwn, 'an answer or a timeout without its call'),
    ...failIf(route === 'job' && named.some(({ jobId }) => jobId === null), 'a job that is not named'),
    ...failIf(route === 'direct' && named.some(({ jobId }) => jobId !== null), 'a job on the direct route'),
  ];
}

function findEndProblems(scenario: Scenario, log: EventLog, hasGivenUp: boolean) {
  const calledAt = log.time('restart-called');
  if (hasGivenUp) return failIf(!(log.time('harness-timeout') > calledAt), 'the timeout did not follow the restart');
  if (scenario !== 'deadline' && log.count('deadline-reached')) return ['unexpected deadline during the hold'];
  // Stop tests the response to the request, even if the harness never cancels.
  if (scenario === 'stop') return [];
  if (log.all('user-stopped', 'restart-cancelled').length) return ['the restart was interrupted outside the stop case'];
  if (scenario === 'deadline')
    return failIf(!(log.time('deadline-reached') - calledAt >= DEADLINE_MS), 'the deadline was missing or early');
  return failIf(!(log.time('device-ready') > calledAt), 'the recording does not show how the restart ended');
}

function isTooShort(log: EventLog, { plannedHoldMs }: HarnessEvidence) {
  return log.time('device-ready') - log.time('restart-called') < plannedHoldMs;
}

/** The user has to act while the harness waits for an answer. Between two waits there is nothing to interrupt. */
function findUserProblems(scenario: Scenario, log: EventLog, { plannedHoldMs }: HarnessEvidence) {
  if (scenario !== 'pause' && scenario !== 'steer' && scenario !== 'stop') return [];
  const kind = ({ pause: 'user-paused', steer: 'user-steered', stop: 'user-stopped' } as const)[scenario];
  const [calledAt, actedAt] = [log.time('restart-called'), log.time(kind)];
  const plannedEnd = calledAt + plannedHoldMs;
  // Otherwise a stop that waited for the restart would look like a quick one.
  const latest = scenario === 'stop' ? plannedEnd - QUIT_BUDGET_MS : plannedEnd;
  const isDuringRestart = actedAt > calledAt && actedAt < latest && !(log.endedAt() < actedAt);
  return [
    ...failIf(log.count(kind) !== 1 || !isDuringRestart, `${kind} did not happen once during the restart`),
    ...failIf(!log.openCallAt(kind), `${kind} did not happen during a call`),
    ...failIf(scenario === 'pause' && log.count('user-resumed') !== 1, 'not resumed once'),
  ];
}
