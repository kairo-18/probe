// What starts from a saved sign-in prove: reuse one after the other, and on top of that two copies at once. Both levels
// have to come from the same saved state and the same user, and the times have to show the order that is claimed.
import type { AttemptRow } from '../attempt-row.ts';
import { failIf } from '../gate.ts';
import { type TypeOf, isCount, isDigest, isFlag, oneOf, orNull, shape } from '../shape.ts';

/** "Some after access-token expiry" is read as at least two of the five. */
const MIN_EXPIRED_STARTS = 2;
export const SEQUENTIAL_STARTS = 5;
/** Attempts 1 and 2 run at once. Attempt 3 comes after both, because a server may revoke the login only then. */
export const CONCURRENT_STARTS = 3;

export const isStart = shape({
  kind: oneOf('start'),
  /** The restored state, before it was copied. */
  savedStateDigest: isDigest,
  wantedIdentity: isDigest,
  shownIdentity: orNull(isDigest),
  showsSignedOut: isFlag,
  /** Responses the server gave to this start. A cached profile needs none. */
  freshResponses: isCount,
  /** When the copy was started, its user read, and the copy stopped. Milliseconds since the run began, on one clock that
   * never goes back. */
  startedAtMs: isCount,
  checkedAtMs: isCount,
  stoppedAtMs: isCount,
  /** At `startedAtMs`, on the same clock. */
  accessTokenAgeMs: isCount,
  accessTokenLifetimeMs: isCount,
});
export type Start = TypeOf<typeof isStart>;

interface StartAttempt {
  row: AttemptRow;
  start: Start;
}

/** By attempt, not by place in the file, so that the times are held against the order that the attempts claim. */
export function startsOf(rows: AttemptRow<{ kind: string }>[], caseId: string): StartAttempt[] {
  return rows
    .flatMap((row) => (row.caseId === caseId && isStart(row.evidence) ? [{ row, start: row.evidence }] : []))
    .toSorted((one, other) => one.row.attempt - other.row.attempt);
}

export function isWrongUser({ shownIdentity, wantedIdentity }: Start) {
  return shownIdentity !== null && shownIdentity !== wantedIdentity;
}

/** Catches a start that names the wrong user as the wanted one: one saved state holds one user. */
export function hasStateOfTwoUsers(starts: Start[]) {
  const shown = starts.filter(({ shownIdentity }) => shownIdentity !== null);
  return (
    countKinds(shown.map((start) => start.savedStateDigest + start.shownIdentity)) >
    countKinds(shown.map((start) => start.savedStateDigest))
  );
}

/** Of a single start. A wrong user is named by the gate, for every method. */
export function whyNotReused({ shownIdentity, showsSignedOut, freshResponses }: Start) {
  return [
    ...failIf(shownIdentity === null || showsSignedOut, 'signed out or not confirmed'),
    ...failIf(freshResponses === 0, 'unknown: no fresh answer from the server'),
  ];
}

/** Of the starts together, once all are there. */
export function whyNotInARow(attempts: StartAttempt[]) {
  const starts = attempts.map(({ start }) => start);
  return [
    ...whyNotOneSubject(attempts),
    ...failIf(
      starts.filter(isExpired).length < MIN_EXPIRED_STARTS,
      `fewer than ${MIN_EXPIRED_STARTS} starts after the access token expired`,
    ),
    ...failIf(
      starts.some((start, index) => index > 0 && !isAfter(start, starts[index - 1])),
      'the starts were not shown to run one after the other',
    ),
  ];
}

export function isProvenInARow(attempts: StartAttempt[]) {
  return attempts.length === SEQUENTIAL_STARTS && areAllReused(attempts) && whyNotInARow(attempts).length === 0;
}

/** Concurrent reuse counts only on top of sequential reuse, for the same state and user. */
export function whyNotAtOnce(sequential: StartAttempt[], concurrent: StartAttempt[]) {
  const [first, second, third] = concurrent.map(({ start }) => start);
  if (!first || !second || !third) return ['not all starts were measured'];
  const lastSequential = sequential.at(-1)?.start;
  return [
    ...failIf(!isProvenInARow(sequential), 'sequential reuse is not proven'),
    ...failIf(
      ![first, second].every((copy) => isAfter(copy, lastSequential)),
      'the pair did not follow the sequential starts',
    ),
    ...failIf(!areAllReused(concurrent), 'a start was signed out, not confirmed or without a fresh answer'),
    ...whyNotOneSubject([...sequential, ...concurrent]),
    ...failIf(![first, second].every(isExpired), 'the two copies did not both start after the access token expired'),
    ...failIf(!isOverlapping(first, second), 'the two copies were not shown to run at once'),
    ...failIf(!isAfter(third, first) || !isAfter(third, second), 'the third start was not shown to come after both'),
  ];
}

/** An update keeps the user only if another build starts from the very state that the first build saved. */
export function whyNotUpgraded(sequential: StartAttempt[], upgraded: StartAttempt[]) {
  if (upgraded.length < SEQUENTIAL_STARTS) return ['not all starts were measured'];
  const originalBuilds = new Set(sequential.map(({ row }) => row.buildDigest));
  return [
    ...failIf(!isProvenInARow(sequential), 'sequential reuse is not proven'),
    ...failIf(!areAllReused(upgraded), 'a start was signed out, not confirmed or without a fresh answer'),
    ...whyNotInARow(upgraded),
    ...failIf(
      upgraded.some(({ row }) => originalBuilds.has(row.buildDigest)),
      'the starts used the original build',
    ),
    ...whyNotOneState([...sequential, ...upgraded]).map((reason) => `with the original build: ${reason}`),
  ];
}

export function isExpired({ accessTokenAgeMs, accessTokenLifetimeMs }: Start) {
  return accessTokenLifetimeMs > 0 && accessTokenAgeMs > accessTokenLifetimeMs;
}

function areAllReused(attempts: StartAttempt[]) {
  return attempts.every(({ start }) => !isWrongUser(start) && whyNotReused(start).length === 0);
}

function whyNotOneSubject(attempts: StartAttempt[]) {
  return [...whyNotOneState(attempts), ...whyNotOneBuild(attempts)];
}

function whyNotOneBuild(attempts: StartAttempt[]) {
  return [
    ...failIf(
      attempts.some(({ row }) => row.buildDigest === null),
      'missing build digest for a start',
    ),
    ...failIf(countKinds(attempts.map(({ row }) => row.buildDigest)) > 1, 'the starts used different builds'),
  ];
}

function whyNotOneState(attempts: StartAttempt[]) {
  const starts = attempts.map(({ start }) => start);
  // One saved state holds one token, so its time of issue is the same however late a copy starts.
  const tokens = starts.map((start) => `${start.startedAtMs - start.accessTokenAgeMs} ${start.accessTokenLifetimeMs}`);
  return [
    ...failIf(countKinds(starts.map((start) => start.savedStateDigest)) > 1, 'the starts used different saved states'),
    ...failIf(countKinds(starts.map((start) => start.wantedIdentity)) > 1, 'the starts were for different users'),
    ...failIf(countKinds(tokens) > 1, 'unknown: the token ages do not fit the times of the starts'),
    ...failIf(!starts.every(isInOrder), 'unknown: a start was not checked between its start and its stop'),
  ];
}

function isInOrder({ startedAtMs, checkedAtMs, stoppedAtMs }: Start) {
  return startedAtMs < checkedAtMs && checkedAtMs < stoppedAtMs;
}

/** Equal times do not show an order. */
function isAfter(later: Start, earlier: Start | undefined) {
  return earlier !== undefined && later.startedAtMs > earlier.stoppedAtMs;
}

/** Each user was read while the other copy ran. One that was still booting or already stopping shows nothing. */
function isOverlapping(first: Start, second: Start) {
  return (
    Math.max(first.startedAtMs, second.startedAtMs) < Math.min(first.checkedAtMs, second.checkedAtMs) &&
    Math.max(first.checkedAtMs, second.checkedAtMs) < Math.min(first.stoppedAtMs, second.stoppedAtMs)
  );
}

function countKinds(values: unknown[]) {
  return new Set(values).size;
}
