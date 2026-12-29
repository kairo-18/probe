// What went wrong in one attempt, if anything. A finding ends the route, and leaves the harness the other one.
import { failIf } from '../gate.ts';
import { EventLog } from './event-log.ts';
import {
  DEADLINE_MS,
  type HarnessEvent,
  type HarnessEvidence,
  QUIT_BUDGET_MS,
  type Route,
  SHORT_CALL_MS,
  type Scenario,
  TOOL_TIMEOUT_MS,
  readCaseId,
} from './harness-evidence.ts';

interface Attempt {
  route: Route;
  scenario: Scenario;
  log: EventLog;
  evidence: HarnessEvidence;
}

export function judgeAttempt(caseId: string, evidence: HarnessEvidence): string[] {
  const planned = readCaseId(caseId);
  if (!planned) return [];
  const log = new EventLog(evidence.events);
  const attempt: Attempt = { ...planned, log, evidence };
  const { activeMsDuringHold, tokensDuringHold } = evidence;
  const isJob = planned.route === 'job';
  return [
    ...failIf(log.count('restart-called') !== 1, `${log.count('restart-called')} restarts were asked for, not one`),
    ...failIf(log.count('harness-timeout') > 0, 'the harness gave up waiting'),
    ...failIf(activeMsDuringHold > 0, 'the restart was charged as active time'),
    // Waiting for a job takes model turns. They are reported with their cost.
    ...failIf(!isJob && tokensDuringHold > 0, 'the restart used tokens'),
    ...judgeAnswers(attempt),
    ...(isJob ? judgeWaits(attempt) : failIf(log.count('wait-called') > 0, 'waits do not belong to this route')),
    ...judgeScenario(attempt),
  ];
}

function judgeAnswers({ route, scenario, log, evidence }: Attempt) {
  const answers = log.count('restart-answered');
  // A stopped harness is gone, so nobody has to answer it.
  const mayBeSilent = scenario === 'stop' && route === 'direct' && answers === 0;
  return [
    ...failIf(answers !== 1 && !mayBeSilent, 'not exactly one answer'),
    ...judgeOrder(log, evidence.toolTimeoutMs, scenario === 'stop'),
  ];
}

/** The harness asks for a job first, then waits for that job one call at a time. Stop can interrupt the last call. */
function judgeOrder(log: EventLog, toolTimeoutMs: number, isStopped: boolean) {
  const seen = new Set<string>();
  let pending: HarnessEvent | undefined;
  for (const event of log.all('restart-called', 'wait-called', 'restart-answered', 'wait-answered')) {
    const { kind, callId } = event;
    if (kind === 'restart-called' || kind === 'wait-called') {
      if (!callId || seen.has(callId) || pending || (kind === 'wait-called' && !seen.size))
        return ['missing, repeated or out-of-order call'];
      seen.add(callId);
      pending = event;
      continue;
    }
    if (pending?.callId !== callId || (pending.kind === 'restart-called') !== (kind === 'restart-answered'))
      return ['answer does not match the open call'];
    const tookMs = event.atMs - pending.atMs;
    if (kind === 'wait-answered' && tookMs >= SHORT_CALL_MS) return ['a wait took 60 s or more'];
    if (tookMs >= toolTimeoutMs) return ['an answer came after the tool timeout'];
    pending = undefined;
  }
  return failIf(Boolean(pending) && !isStopped, 'a call went unanswered');
}

function judgeWaits({ log }: Attempt) {
  const [handedOver] = log.all('restart-answered');
  const waits = log.all('wait-called', 'wait-answered');
  const isRunning = ({ atMs }: HarnessEvent) => !(atMs >= log.endedAt());
  const isAtOnce = log
    .all('wait-answered')
    .some((answer) => isRunning(answer) && log.all('wait-called').some((call) => isSameMoment(call, answer)));
  const openAtStop = log.openCallAt('user-stopped');
  return [
    ...failIf(!(log.time('restart-answered') - log.time('restart-called') < SHORT_CALL_MS), 'the job came too late'),
    ...failIf(
      waits.some(({ jobId }) => jobId !== handedOver?.jobId),
      'a wait for another job than the one returned',
    ),
    ...failIf(!log.all('wait-called').some(isRunning), 'nobody waited for the job while it ran'),
    ...failIf(isAtOnce, 'a wait did not wait'),
    ...failIf(
      openAtStop !== undefined && log.time('user-stopped') - openAtStop.atMs >= SHORT_CALL_MS,
      'a wait took 60 s or more',
    ),
  ];
}

function isSameMoment(call: HarnessEvent, answer: HarnessEvent) {
  return call.callId === answer.callId && call.atMs === answer.atMs;
}

function judgeScenario(attempt: Attempt): string[] {
  const { scenario, log } = attempt;
  if (scenario === 'deadline') return judgeDeadline(log);
  if (scenario === 'stop') return judgeStop(log);
  const readyAt = log.time('device-ready');
  return [
    ...failIf(log.count('device-ready') !== 1, 'the device was not ready exactly once'),
    ...failIf(!(log.toldAt() >= readyAt), 'the harness was told before the device was ready'),
    ...failIf(!(log.time('next-call') >= log.toldAt()), 'the harness did not go on after the answer'),
    ...(scenario === 'pause' ? judgePause(log, readyAt) : []),
    ...(scenario === 'steer' ? judgeSteer(log) : []),
  ];
}

function judgeDeadline(log: EventLog) {
  const calledAt = log.time('restart-called');
  const reachedAfterMs = log.time('deadline-reached') - calledAt;
  const isInTime = reachedAfterMs >= DEADLINE_MS && reachedAfterMs < TOOL_TIMEOUT_MS;
  const toldAt = log.toldAt();
  return [
    ...failIf(!isInTime, 'the deadline did not end the restart at 180 s'),
    ...failIf(log.count('device-ready') > 0, 'the restart went on after its deadline'),
    ...failIf(!(toldAt >= log.time('deadline-reached')), 'the tester was not told about the deadline'),
    // Counted from the restart on both routes, so that short waits cannot stretch it.
    ...failIf(!(toldAt - calledAt < TOOL_TIMEOUT_MS), 'the tester heard of the deadline after 240 s'),
    ...failIf(!(log.last('report-refused') >= toldAt), 'unknown: nobody tried to report afterwards'),
    ...failIf(log.count('report-accepted') > 0, 'a report was accepted after the deadline'),
  ];
}

/** Pausing must not wait for the restart to end, and nothing may be asked for until the user resumes. */
function judgePause(log: EventLog, readyAt: number) {
  const [confirmedAt, resumedAt] = [log.time('pause-confirmed'), log.time('user-resumed')];
  const isBusy = log
    .all('restart-called', 'wait-called', 'next-call')
    .some(({ atMs }) => atMs > confirmedAt && atMs < resumedAt);
  return [
    ...failIf(!(confirmedAt >= log.time('user-paused') && confirmedAt < readyAt), 'the pause waited for the restart'),
    ...failIf(!(resumedAt > confirmedAt), 'resumed before the pause was confirmed'),
    ...failIf(isBusy, 'the harness went on while paused'),
  ];
}

function judgeSteer(log: EventLog) {
  const isDelivered = log.count('steer-delivered') === 1 && log.time('steer-delivered') >= log.time('user-steered');
  return failIf(!isDelivered, 'the message was not delivered once');
}

function judgeStop(log: EventLog) {
  const stoppedAt = log.time('user-stopped');
  const ended = [log.time('restart-cancelled'), log.time('harness-ended')];
  const isBusy = log
    .all('restart-called', 'wait-called', 'next-call', 'device-ready')
    .some(({ atMs }) => atMs > stoppedAt);
  return [
    ...failIf(
      !ended.every((time) => time >= stoppedAt && time - stoppedAt <= QUIT_BUDGET_MS),
      'stopping took longer than the 5 s that the shell gives',
    ),
    ...failIf(isBusy, 'something went on after the stop'),
  ];
}
