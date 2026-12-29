// What was seen after one action, without a word of the app in it: values are numbered in the order they appeared.
import { type TypeOf, isCount, isLabel, listOf, matches, oneOf, orNull, shape } from '../shape.ts';

const MAX_SAMPLES = 500;

/** Why a screen says nothing about the bug. None of them can be approved as the corrected behaviour. */
export const BLOCKERS = [
  'progress',
  'network-error',
  'expired-user',
  'wrong-role',
  'stale-message',
  'incomplete-tree',
  'app-left',
  'driver-lost',
] as const;

const isSample = shape({
  /** After the action was sent. Before it, the time since watching began. */
  atMs: isCount,
  /** Which value the anchor shows: v1, v2 … Null when it cannot be read. */
  value: orNull((value): value is string => matches(value, /^v\d{1,4}$/)),
  /** `field-rejection` is an error attached to the right field, the one outcome a developer can approve. */
  outcome: oneOf('primary', 'field-rejection', 'other'),
  blocker: orNull(oneOf(...BLOCKERS)),
  /** The recipe's bug check, evaluated on this sample. Never read by the completion rule. */
  check: oneOf('true', 'false', 'unknown'),
});
export type Sample = TypeOf<typeof isSample>;

export const isAction = shape({
  id: isLabel,
  /** Actions between two clean restarts share a number. */
  segment: isCount,
  /** On the clock of the attempt. */
  sentAtMs: isCount,
  dispatch: oneOf('sent', 'uncertain'),
  /** What the recipe knew before this attempt. */
  slowestSeenMs: isCount,
  horizonMs: isCount,
  before: listOf(isSample, MAX_SAMPLES),
  after: listOf(isSample, MAX_SAMPLES),
});
export type Action = TypeOf<typeof isAction>;
