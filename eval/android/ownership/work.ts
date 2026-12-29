// Everything a run starts can be given up at one place. After that nothing new is started, and only then is anything
// cleaned up: a program started behind the back of the cleanup would survive it.
import { setMaxListeners } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

/** Of this process. Whoever starts a program looks at its signal right before, or hands it over. */
export const work = new AbortController();
setMaxListeners(0, work.signal);

export function pauseFor(durationMs: number) {
  return sleep(durationMs, undefined, { signal: work.signal });
}

/**
 * Runs the lanes side by side. When one breaks, or `isDisturbed` says so or fails, the others are given up.
 * Returns or throws only after every lane has ended.
 */
export async function runLanes<Result>(
  lanes: (() => Promise<Result>)[],
  isDisturbed: () => Promise<boolean>,
  { everyMs, controller = work }: { everyMs: number; controller?: AbortController },
) {
  const over = new AbortController();
  let wasDisturbed = false;
  const watch = watchFor(isDisturbed, everyMs, over.signal)
    .then((isFound) => (wasDisturbed = isFound))
    .catch(() => (wasDisturbed = true))
    .finally(() => wasDisturbed && controller.abort());
  const giveUp = (error: unknown) => {
    controller.abort();
    throw error;
  };
  const settled = await Promise.allSettled(lanes.map((lane) => lane().catch(giveUp)));
  over.abort();
  await watch;
  const broken = settled.find(({ status }) => status === 'rejected');
  if (broken?.status === 'rejected' && !wasDisturbed) throw broken.reason;
  const results = settled.flatMap((lane) => (lane.status === 'fulfilled' ? [lane.value] : []));
  return { wasDisturbed, results };
}

async function watchFor(isDisturbed: () => Promise<boolean>, everyMs: number, over: AbortSignal) {
  while (!over.aborted) {
    if (await isDisturbed()) return true;
    await sleep(everyMs, undefined, { signal: over }).catch(() => {});
  }
  return false;
}
