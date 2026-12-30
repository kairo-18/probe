import { createHash } from 'node:crypto';

const WARN_AT = 3;
const REFUSE_AT = 5;

/** Notices a tester that keeps doing the same thing on a page that does not change. */
export class RepeatedActionGuard {
  private readonly attempts = new Map<string, number>();

  /** Returns a warning for the tester, or ''. Throws when the action must not be tried again. */
  check(toolName: string, input: unknown, url: string, snapshot: string) {
    const snapshotWithoutRefs = snapshot.replace(/\[ref=(?:f\d+)?e\d+\]/g, '');
    const snapshotHash = createHash('sha256').update(snapshotWithoutRefs).digest('hex');
    const key = JSON.stringify([toolName, input, url, snapshotHash]);
    const attempt = (this.attempts.get(key) ?? 0) + 1;
    this.attempts.set(key, attempt);
    if (attempt >= REFUSE_AT) throw Error('Repeated action refused. Choose a different test.');
    return attempt >= WARN_AT ? 'Repeated action. Change approach.\n' : '';
  }
}
