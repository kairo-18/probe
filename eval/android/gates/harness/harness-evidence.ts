// What a collector writes down for G6: the order and times of events on Probe's own side, and how the attempt was set
// up. Calls and jobs are numbered in the order they appeared, so that no identifier of a harness has a place here.
import { type TypeOf, isCount, listOf, matches, oneOf, orNull, shape } from '../shape.ts';

export const HARNESSES = ['pi', 'opencode'] as const;
/** `direct` answers when the device is ready. `job` answers at once and is asked again with read-only waits. */
export const ROUTES = ['direct', 'job'] as const;
export const SCENARIOS = ['hold-60', 'hold-75', 'hold-90', 'hold-180', 'deadline', 'pause', 'steer', 'stop'] as const;
export type Harness = (typeof HARNESSES)[number];
export type Route = (typeof ROUTES)[number];
export type Scenario = (typeof SCENARIOS)[number];

export const DEADLINE_MS = 180_000;
/** Set for both harnesses. The deadline has to end the call before the harness does. */
export const TOOL_TIMEOUT_MS = 240_000;
/** PI gives up after this time when nobody sets another one. Waits stay below it. */
export const SHORT_CALL_MS = 60_000;
/** The shell ends the engine after this time. */
export const QUIT_BUDGET_MS = 5000;
/** The user acts in the middle of a restart as long as the middle case of the plan, 60 to 90 s being the usual ones. */
const INTERRUPTED_HOLD_MS = 90_000;

/** How long the restart has to be made to take, at least. */
export const MIN_HOLD_MS: Record<Scenario, number> = {
  'hold-60': 60_000,
  'hold-75': 75_000,
  'hold-90': 90_000,
  'hold-180': 180_000,
  deadline: DEADLINE_MS + 1,
  pause: INTERRUPTED_HOLD_MS,
  steer: INTERRUPTED_HOLD_MS,
  stop: INTERRUPTED_HOLD_MS,
};

const isEvent = shape({
  atMs: isCount,
  kind: oneOf(
    'restart-called',
    'restart-answered',
    'wait-called',
    'wait-answered',
    'device-ready',
    'deadline-reached',
    'restart-cancelled',
    'harness-timeout',
    'harness-ended',
    /** The next tool call after the restart, which shows that the harness took the answer. */
    'next-call',
    'report-refused',
    'report-accepted',
    'user-paused',
    'pause-confirmed',
    'user-resumed',
    'user-steered',
    'steer-delivered',
    'user-stopped',
  ),
  /** Joins an answer or a timeout with its call: call-1, call-2 … */
  callId: orNull((value): value is string => matches(value, /^call-\d{1,4}$/)),
  /** The job that a restart returned, and that a wait asked for or was told about: job-1 … */
  jobId: orNull((value): value is string => matches(value, /^job-\d{1,4}$/)),
});
export const isHarnessEvidence = shape({
  /** `virtual` time is for simulations. */
  clock: oneOf('virtual', 'monotonic'),
  /** As configured in the harness for this attempt, on either route. */
  toolTimeoutMs: isCount,
  /** How long the restart was made to take. For the deadline, longer than it. */
  plannedHoldMs: isCount,
  events: listOf(isEvent, 1000),
  /** What Probe charged to the tester between the call and the end of the restart. */
  activeMsDuringHold: isCount,
  tokensDuringHold: isCount,
  extraModelTurns: isCount,
});
export type HarnessEvidence = TypeOf<typeof isHarnessEvidence>;
export type HarnessEvent = TypeOf<typeof isEvent>;

export function caseIdOf(harness: Harness, route: Route, scenario: Scenario) {
  return `${harness}-${route}-${scenario}`;
}

/** Null for a name that is not planned. */
export function readCaseId(caseId: string): { route: Route; scenario: Scenario } | null {
  const scenario = SCENARIOS.find((name) => caseId.endsWith(`-${name}`));
  return scenario ? { route: caseId.includes('-job-') ? 'job' : 'direct', scenario } : null;
}
