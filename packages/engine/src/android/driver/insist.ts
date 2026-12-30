import { setTimeout as sleep } from 'node:timers/promises';
import { work } from '../../../../../eval/android/ownership/work.ts';

const ATTEMPTS = 6;

/**
 * For the first commands after a start. Android is still busy then, and now and then has no memory for one more
 * process. `run` has to be safe to repeat. The last failure is thrown, so nothing passes that never ran.
 */
export async function insist<Result>(run: () => Promise<Result>, pauseMs = 2000): Promise<Result> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      work.signal.throwIfAborted();
      if (attempt === ATTEMPTS) throw error;
    }
    await sleep(pauseMs, undefined, { signal: work.signal });
  }
}
