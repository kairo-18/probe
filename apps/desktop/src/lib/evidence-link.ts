import type { ConsoleEntry, Finding, NetworkEntry } from '@probe/contract';

/** Where a line of evidence was recorded. */
export interface EvidenceLink {
  tab: 'console' | 'network';
  k: number;
  t: number;
}

/** "POST /api/bookings  201  912 ms", as the engine writes a request. */
const REQUEST_LINE = /^([A-Z]+) (\S+)\s+(\d{3}|failed)\s+(\d+) ms/;

/** Finds the recorded request or console error that a line of evidence quotes, or null for other lines. */
export function findEvidence(
  line: string,
  { k }: Pick<Finding, 'k'>,
  requests: readonly NetworkEntry[],
  consoleEntries: readonly ConsoleEntry[],
): EvidenceLink | null {
  const [, method, path, status, duration] = REQUEST_LINE.exec(line) ?? [];
  if (method) {
    const request = requests.findLast(
      (entry) =>
        entry.k <= k &&
        entry.method === method &&
        entry.path === path &&
        String(entry.status ?? 'failed') === status &&
        entry.durationMs === Number(duration),
    );
    return request ? { tab: 'network', k: request.k, t: request.t } : null;
  }
  // Long messages are cut in evidence.
  const entry = consoleEntries.findLast((entry) => entry.k <= k && !!line && entry.message.startsWith(line));
  return entry ? { tab: 'console', k: entry.k, t: entry.t } : null;
}
