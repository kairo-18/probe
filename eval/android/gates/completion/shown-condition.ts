// Does a recording show what its case is about? An empty or cut-off one is inconclusive for the wrong reason, so the
// verdict alone proves nothing. What the screen cannot tell comes from the fixture's own log. Only the scorer reads it.
import { type FixtureEvent, type Replay, decideAttempt } from './replay-attempt.ts';
import type { Action, Sample } from './timeline.ts';

export const CONTROL_CATEGORIES = [
  'lost-tap',
  'stale-marker',
  'delayed-update',
  'connection-error',
  'expired-user',
  'incomplete-tree',
] as const;
export type Condition =
  | (typeof CONTROL_CATEGORIES)[number]
  | 'two-adds'
  | 'two-adds-stale-status'
  | 'transient-buggy-value'
  | 'tap-lost-by-driver'
  | 'rebuilt-dead-button'
  | 'field-rejection'
  | 'network-error'
  | 'stale-validation'
  | 'expired-account'
  | 'wrong-role'
  | 'first-ends-during-second'
  | 'hidden-field-error'
  | 'spinner-forever'
  | 'splash-5s'
  | 'splash-70s'
  | 'late-change'
  | 'renamed-markers'
  | 'second-journey';

/** How long the fixture takes for its final value in the two-add case. */
const DELAYED_WRITE_MS = 1500;
const QUIET_MS = 1000;

export function showsCondition(condition: Condition, replay: Replay): boolean {
  if (condition === 'splash-5s' || condition === 'splash-70s') return showsSplash(condition, replay);
  const last = replay.actions.at(-1);
  return last !== undefined && CHECKS[condition]({ replay, last });
}

type Check = (recording: { replay: Replay; last: Action }) => boolean;
const CHECKS: Record<Exclude<Condition, 'splash-5s' | 'splash-70s'>, Check> = {
  'lost-tap': ({ last }) => last.after.length > 0 && !changes(last),
  'stale-marker': ({ last }) => hasBlocker(last, 'stale-message'),
  'delayed-update': ({ last }) => changesAfter(last, last.slowestSeenMs),
  'connection-error': ({ last }) => hasBlocker(last, 'network-error'),
  'expired-user': ({ last }) => hasBlocker(last, 'expired-user'),
  'incomplete-tree': ({ last }) => hasBlocker(last, 'incomplete-tree'),
  'two-adds': ({ replay }) => showsTwoAdds(replay),
  'two-adds-stale-status': ({ replay, last }) => showsTwoAdds(replay) && showsStaleStatus(replay, last),
  'transient-buggy-value': ({ last }) => isWatched(last) && showsTransientValue(last),
  // Without a line of the launch, a silent log would look the same as a lost tap.
  'tap-lost-by-driver': ({ replay, last }) =>
    isWatched(last) && !changes(last) && has(replay, 'launched') && !has(replay, 'tap-received', last),
  'rebuilt-dead-button': ({ replay, last }) => isWatched(last) && !changes(last) && showsDeadButton(replay, last),
  'field-rejection': ({ replay }) => decideAttempt(replay).hasAlternative,
  'network-error': ({ last }) => isWatched(last) && hasBlocker(last, 'network-error'),
  'stale-validation': ({ last }) => isWatched(last) && hasBlocker(last, 'stale-message'),
  'expired-account': ({ last }) => isWatched(last) && hasBlocker(last, 'expired-user'),
  'wrong-role': ({ last }) => isWatched(last) && hasBlocker(last, 'wrong-role'),
  'first-ends-during-second': ({ replay }) => showsOverlap(replay),
  'hidden-field-error': ({ replay, last }) =>
    isWatched(last) &&
    has(replay, 'hidden-value-rejected', last) &&
    last.after.some(({ outcome }) => outcome !== 'primary'),
  'spinner-forever': ({ last }) => isWatched(last) && showsEndlessProgress(last),
  // The driver may have stopped looking by then. The fixture still says when it was done.
  'late-change': ({ replay, last }) => isWatched(last) && finishedAfter(replay, last) > last.horizonMs,
  'renamed-markers': ({ replay, last }) => isWatched(last) && has(replay, 'markers-renamed'),
  'second-journey': ({ replay }) => showsSecondJourney(replay),
};

/** Sent, with a look before it and one at the end of its horizon. */
function isWatched({ dispatch, before, after, horizonMs }: Action) {
  return dispatch === 'sent' && before.length >= 2 && (after.at(-1)?.atMs ?? -1) >= horizonMs;
}

function hasBlocker({ after }: Action, name: Sample['blocker']) {
  return after.some(({ blocker }) => blocker === name);
}

function changes(action: Action) {
  return changesAfter(action, -1);
}

function changesAfter({ before, after }: Action, sinceMs: number) {
  return after.some(({ atMs, value }, index) => atMs > sinceMs && value !== (after[index - 1] ?? before.at(-1))?.value);
}

function find({ fixtureLog }: Replay, kind: FixtureEvent['kind'], action?: Action) {
  return fixtureLog.find((event) => event.kind === kind && event.action === (action?.id ?? null));
}

function has(replay: Replay, kind: FixtureEvent['kind'], action?: Action) {
  return find(replay, kind, action) !== undefined;
}

/** NaN when the fixture did not say so, and every comparison with that is false. */
function finishedAfter(replay: Replay, action: Action) {
  return (find(replay, 'effect-finished', action)?.atMs ?? Number.NaN) - action.sentAtMs;
}

function showsTwoAdds(replay: Replay) {
  const { actions } = replay;
  return (
    actions.length === 2 &&
    actions[0]?.id !== actions[1]?.id &&
    actions.every((action) => {
      const finishedMs = finishedAfter(replay, action);
      const isDelayed = finishedMs >= DELAYED_WRITE_MS && finishedMs <= action.horizonMs;
      return isWatched(action) && has(replay, 'tap-received', action) && isDelayed;
    })
  );
}

function showsStaleStatus(replay: Replay, last: Action) {
  const shownMs = (find(replay, 'stale-status-shown', last)?.atMs ?? Number.NaN) - last.sentAtMs;
  return shownMs >= 0 && shownMs < finishedAfter(replay, last);
}

function showsTransientValue({ after, horizonMs }: Action) {
  const end = after.find(({ atMs }) => atMs >= horizonMs);
  return end?.check === 'false' && after.some(({ atMs, check }) => atMs < end.atMs && check === 'true');
}

function showsDeadButton(replay: Replay, last: Action) {
  const rebuiltAtMs = find(replay, 'button-rebuilt')?.atMs ?? Number.NaN;
  const receivedAtMs = find(replay, 'tap-received', last)?.atMs ?? Number.NaN;
  return rebuiltAtMs <= receivedAtMs && !has(replay, 'effect-finished', last);
}

function showsOverlap(replay: Replay) {
  const [first, second, ...others] = replay.actions;
  if (!first || !second || others.length > 0 || first.id === second.id) return false;
  const areReceived = [first, second].every((action) => has(replay, 'tap-received', action));
  return areReceived && first.sentAtMs + finishedAfter(replay, first) > second.sentAtMs;
}

function showsEndlessProgress({ after }: Action) {
  const first = after.findIndex(({ blocker }) => blocker === 'progress');
  const sinceMs = (after.at(-1)?.atMs ?? 0) - (after[first]?.atMs ?? Number.NaN);
  return sinceMs >= QUIET_MS && after.slice(first).every(({ blocker }) => blocker === 'progress');
}

/** The fixture saw the steps of this journey and none of the one before the clean restart. */
function showsSecondJourney({ actions, fixtureLog }: Replay) {
  const received = fixtureLog.filter(({ kind }) => kind === 'tap-received').map(({ action }) => action);
  const isOwn = received.every((name) => actions.some(({ id }) => id === name));
  return isOwn && actions.every((action) => action.segment >= 2 && isWatched(action) && received.includes(action.id));
}

function showsSplash(condition: 'splash-5s' | 'splash-70s', replay: Replay) {
  const endedAtMs = find(replay, 'splash-ended')?.atMs ?? Number.NaN;
  const { readyAtMs } = replay.start;
  if (condition === 'splash-70s') return endedAtMs >= 70_000 && (readyAtMs === null || readyAtMs >= endedAtMs);
  return endedAtMs >= 5000 && readyAtMs !== null && readyAtMs >= endedAtMs;
}
