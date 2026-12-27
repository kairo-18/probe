import { setTimeout as sleep } from 'node:timers/promises';

const RETRY_DELAYS_MS = [100, 400];
const LOOKUP_FAILURE = /\bgetaddrinfo (?:ENOTFOUND|EAI_AGAIN)\b/;
const LOST_CONNECTION = /\b(?:ECONNRESET|socket hang up)\b/;

/**
 * Tries again after a brief network failure. Without it, one lost lookup among thousands breaks a page, and a
 * tester reports that as a bug of the app. `isRepeatable` is false for a request that the app may have acted on.
 * No attempt starts after the deadline.
 */
export async function retryNetworkFailure<Result>(
  isRepeatable: boolean,
  attempt: () => Promise<Result>,
  deadline = Infinity,
) {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await attempt();
    } catch (error) {
      if (!canRepeat(error, isRepeatable) || Date.now() + delay >= deadline) throw error;
      await sleep(delay);
    }
  }
  return attempt();
}

function canRepeat(error: unknown, isRepeatable: boolean) {
  // Playwright adds the address of the request on later lines, and an app may have any text in its addresses.
  const reason = String(error).split('\n')[0]!;
  const wasNothingSent = LOOKUP_FAILURE.test(reason);
  return wasNothingSent || (isRepeatable && LOST_CONNECTION.test(reason));
}
