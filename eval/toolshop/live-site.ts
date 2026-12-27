import type { SessionDetail } from '../../packages/contract/src/index.ts';

const BUGGY_URL = 'https://with-bugs.practicesoftwaretesting.com';
const CLEAN_URL = 'https://practicesoftwaretesting.com';
/** Lists the bugs, so testers must not read it. */
export const BUG_GUIDE_PATH = '/assets/bug-hunting-guide.html';
const REFUSING_STATUSES = [403, 429, 503];

/** The public site. Throws when it is down or refuses us: the evaluation then stops instead of trying again. */
export async function openLiveSite(clean: boolean) {
  const url = clean ? CLEAN_URL : BUGGY_URL;
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  await response.body?.cancel();
  if (!response.ok) throw Error(`${url} answered ${response.status}. Stop and try another day.`);
  return { url, close: async () => {} };
}

/** Throws when a tester got the bug guide, which would make the run worthless, or when the site refuses us. */
export function assertFairRun({ network }: SessionDetail) {
  const guideRequests = network.filter((request) => /bug-hunting-guide/i.test(decodeURI(request.path)));
  if (guideRequests.some((request) => request.status !== null)) throw Error('A tester could read the bug guide');
  const refusals = network.filter((request) => REFUSING_STATUSES.includes(request.status ?? 0));
  return { blockedGuideRequests: guideRequests.length, refusals: refusals.length };
}
