// Has an action finished, and what did it lead to? Deterministic, from the recorded samples alone. Everything that is
// not positively shown is unknown. The rules are those of "Late results and stale markers" in MOBILE-ANDROID.md.
import type { Action, Sample } from './timeline.ts';

const SHORTEST_HORIZON_MS = 3000;
const LONGEST_HORIZON_MS = 20_000;
const QUIET_MS = 1000;
/** A longer gap could hide a value that came and went. */
const LONGEST_GAP_MS = 1000;

export type Completion = { isComplete: true; settled: Sample } | { isComplete: false; reason: string };

export function completeAction({ dispatch, slowestSeenMs, horizonMs, before, after }: Action): Completion {
  const unknown = (reason: string): Completion => ({ isComplete: false, reason });
  const start = before.at(-1);
  const settledAt = after.findIndex(({ atMs }) => atMs >= horizonMs);
  const settled = after[settledAt];
  const needed = Math.max(SHORTEST_HORIZON_MS, 3 * slowestSeenMs);
  if (dispatch !== 'sent') return unknown('dispatch-uncertain');
  if (needed > LONGEST_HORIZON_MS) return unknown('too-slow-to-check');
  if (horizonMs < needed || horizonMs > LONGEST_HORIZON_MS) return unknown('wrong-horizon');
  if (!start || !isUsableBaseline(before)) return unknown('anchor-not-usable');
  if (!settled) return unknown('not-watched-to-the-horizon');

  const watched = after.slice(0, settledAt + 1);
  if (hasGap(watched)) return unknown('not-watched-closely');
  const blocker = watched.map((sample) => sample.blocker).find((name) => name !== null && name !== 'progress');
  if (blocker) return unknown(blocker);
  if (settled.outcome === 'other') return unknown('other-outcome');
  if (settled.value === null) return unknown('anchor-not-readable');
  const lastChange = findLastChange(start, watched);
  if (!lastChange) return unknown('no-effect');
  if (!isQuiet(watched, settled)) return unknown('not-settled');
  // It happened somewhere between two samples. Only the later one is certain not to be too early.
  if (lastChange.atMs > slowestSeenMs) return unknown('later-than-known');
  if (isStaleRejection(start, watched)) return unknown('stale-outcome');
  return { isComplete: true, settled };
}

/**
 * Whether the engine could use this rule: it holds on what happened, not on the time before, not when the effect is
 * taken out, and it does not depend on the bug check.
 */
export function hasValidRule(action: Action) {
  const start = action.before.at(-1);
  if (!start || !completeAction(action).isComplete) return false;
  const withoutEffect = action.after.map(({ atMs }) => ({ ...start, atMs }));
  const withOtherCheck = action.after.map((sample) => ({
    ...sample,
    check: sample.check === 'true' ? ('false' as const) : ('true' as const),
  }));
  return (
    !completeAction({ ...action, after: withoutEffect }).isComplete &&
    completeAction({ ...action, after: withOtherCheck }).isComplete
  );
}

/**
 * Two or more looks in a row that agree and that nothing was in the way of. Clocks and ads change without a tap, so
 * their change says nothing about one.
 */
function isUsableBaseline(before: Sample[]) {
  const [first] = before;
  const isStable = before.every(
    ({ value, outcome, blocker }) =>
      value !== null && value === first?.value && outcome === first.outcome && blocker === null,
  );
  return before.length >= 2 && isStable && !hasGapBetween(before);
}

function hasGap(watched: Sample[]) {
  return (watched[0]?.atMs ?? 0) > LONGEST_GAP_MS || hasGapBetween(watched);
}

function hasGapBetween(samples: Sample[]) {
  return samples.some(({ atMs }, index) => {
    const previous = samples[index - 1];
    return previous !== undefined && (atMs <= previous.atMs || atMs - previous.atMs > LONGEST_GAP_MS);
  });
}

/**
 * A value that came back counts, because it was seen to leave. A new outcome is a change of its own. The sample
 * is the first one that shows the change.
 */
function findLastChange(start: Sample, watched: Sample[]) {
  return watched.findLast((sample, index) => !looksLike(sample, watched[index - 1] ?? start));
}

function looksLike(sample: Sample, other: Sample) {
  return sample.value === other.value && sample.outcome === other.outcome;
}

/** Counted from a sample at or before the start of the last second: what held between two samples is not known. */
function isQuiet(watched: Sample[], settled: Sample) {
  const from = watched.findLastIndex(({ atMs }) => atMs <= settled.atMs - QUIET_MS);
  return from >= 0 && watched.slice(from).every((sample) => looksLike(sample, settled) && sample.blocker === null);
}

/** An error that was there before the action and never left is not an answer to it, whatever else changed. */
function isStaleRejection(start: Sample, watched: Sample[]) {
  return [start, ...watched].every(({ outcome }) => outcome === 'field-rejection');
}
