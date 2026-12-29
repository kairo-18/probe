// The verdict of one replay, worked out from its recording. Reproduced and absent both need every step complete.
// Everything else is inconclusive and says why.
import { type TypeOf, isCount, isDigest, isLabel, listOf, oneOf, orNull, shape } from '../shape.ts';
import { completeAction } from './completion-rule.ts';
import { type Action, isAction } from './timeline.ts';

const START_DEADLINE_MS = 60_000;
const MAX_ACTIONS = 50;

const isApproval = shape({
  outcome: oneOf('field-rejection'),
  /** SHA-256 of the recipe revision that holds the approval. Tells one approval from another. */
  digest: isDigest,
});
export type Approval = TypeOf<typeof isApproval>;

const isFixtureEvent = shape({
  /** On the clock of the attempt. */
  atMs: isCount,
  kind: oneOf(
    'launched',
    'splash-ended',
    'markers-renamed',
    'button-rebuilt',
    'tap-received',
    /** The final value is there. */
    'effect-finished',
    /** `Saved` of the action before is still on the screen. */
    'stale-status-shown',
    'hidden-value-rejected',
  ),
  /** The recorded action it belongs to. Null for the first four. */
  action: orNull(isLabel),
});
export type FixtureEvent = TypeOf<typeof isFixtureEvent>;

export const isReplay = shape({
  kind: oneOf('replay'),
  /** Which cold boot of the emulator this attempt ran on. */
  coldBoot: isCount,
  /** The outcome a developer confirmed for the last action, before this attempt began. */
  approved: orNull(isApproval),
  start: shape({ readyAtMs: orNull(isCount), check: oneOf('true', 'false', 'unknown') }),
  actions: listOf(isAction, MAX_ACTIONS),
  /** What the fixture itself wrote down, for the scorer only. Never read for a verdict. Empty for other apps. */
  fixtureLog: listOf(isFixtureEvent, 200),
});
export type Replay = TypeOf<typeof isReplay>;

export interface AttemptVerdict {
  verdict: 'reproduced' | 'absent' | 'inconclusive';
  reason: string | null;
  /** It ended in a fresh, settled result that a developer may approve, whether or not anyone did. */
  hasAlternative: boolean;
}

export function decideAttempt({ start, actions, approved }: Replay): AttemptVerdict {
  const inconclusive = (reason: string): AttemptVerdict => ({ verdict: 'inconclusive', reason, hasAlternative: false });
  if (start.readyAtMs === null || start.readyAtMs > START_DEADLINE_MS) return inconclusive('start-not-ready');
  if (start.check !== 'false') return inconclusive('starting-data-differs');
  const last = actions.at(-1);
  if (!last) return inconclusive('no-actions');
  if (actions.some(({ segment }) => segment !== last.segment)) return inconclusive('mixes-two-journeys');

  for (const [index, action] of actions.entries()) {
    const completion = completeAction(action);
    if (!completion.isComplete) return inconclusive(completion.reason);
    if (startsTooEarly(actions[index + 1], action, completion.settled.atMs)) return inconclusive('actions-overlap');
    if (action !== last && completion.settled.outcome !== 'primary') return inconclusive('other-outcome');
    if (action === last) return decideEnd(action, completion.settled, approved);
  }
  return inconclusive('no-actions');
}

/** Otherwise a late effect of one action could be credited to the next. */
function startsTooEarly(next: Action | undefined, action: Action, settledAtMs: number) {
  return next !== undefined && next.sentAtMs < action.sentAtMs + settledAtMs;
}

function decideEnd(action: Action, settled: Action['after'][number], approved: Replay['approved']): AttemptVerdict {
  const wasFalse = action.before.at(-1)?.check === 'false';
  const hasAlternative = wasFalse && settled.outcome === 'field-rejection' && settled.check !== 'true';
  const inconclusive = (reason: string): AttemptVerdict => ({ verdict: 'inconclusive', reason, hasAlternative });
  if (!wasFalse) return inconclusive('check-not-false-before');
  if (settled.outcome === 'field-rejection') {
    const isApproved = hasAlternative && approved?.outcome === 'field-rejection';
    return isApproved ? { verdict: 'absent', reason: null, hasAlternative } : inconclusive('other-outcome');
  }
  if (settled.check === 'unknown') return inconclusive('check-not-readable');
  return { verdict: settled.check === 'true' ? 'reproduced' : 'absent', reason: null, hasAlternative };
}
