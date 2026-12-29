// Keeps a setup that failed apart from a meeting that failed. Only the second says something about Studio, and its row
// uses up the one result that a run may have for each order.
import { SetupError } from '../setup-error.ts';
import type { Checks } from './checks.ts';
import { describeError } from './evidence.ts';

interface Steps<Ready> {
  prepare: () => Promise<Ready>;
  meet: (ready: Ready) => Promise<void>;
  /** Whether nothing is left. Runs exactly once, whatever happens. */
  cleanUp: () => Promise<boolean>;
}

export async function meetAfterSetup<Ready>({ prepare, meet, cleanUp }: Steps<Ready>, checks: Checks) {
  const isClean = () => cleanUp().catch(() => false);
  const ready = await prepare().catch(async (error: unknown) => {
    throw describeFailedSetup(error, await isClean());
  });
  const error = await meet(ready).then(
    () => null,
    // A failed check says more than the error that ended the steps after it.
    (caught: unknown) => (checks.failed().length > 0 ? null : describeError(caught)),
  );
  checks.expect('nothing of Probe is left', await isClean());
  return { ready, error };
}

function describeFailedSetup(error: unknown, isClean: boolean) {
  const reason = error instanceof SetupError ? error.message : `The setup failed: ${describeError(error)}`;
  const leftover = isClean ? '' : '. The cleanup failed too: programs or files of Probe may be left';
  return new SetupError(`${reason}${leftover}. No row was written`);
}
