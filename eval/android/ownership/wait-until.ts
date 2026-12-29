import { setTimeout as sleep } from 'node:timers/promises';
import { work } from './work.ts';

/** Looks four times a second. An error from `isDone` ends the wait. A cleanup passes null: it is never given up. */
export async function waitUntil(
  what: string,
  timeoutMs: number,
  isDone: () => Promise<boolean>,
  signal: AbortSignal | null = work.signal,
) {
  const deadline = Date.now() + timeoutMs;
  signal?.throwIfAborted();
  while (!(await isDone())) {
    signal?.throwIfAborted();
    if (Date.now() > deadline) throw Error(`Gave up waiting for ${what}`);
    await sleep(250);
  }
}
