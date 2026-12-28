// A case is a list of named checks. It passes when it made checks and none failed.
export interface Check {
  name: string;
  isPassed: boolean;
  /** Set when a person said so. Everything else was measured. */
  source?: 'person';
}

export class Checks {
  readonly results: Check[] = [];
  /** Numbers and versions worth keeping. Never paths, serials of real devices or tool output. */
  readonly observations: Record<string, unknown> = {};

  expect(name: string, isPassed: boolean) {
    this.results.push({ name, isPassed });
  }

  expectUnchanged(name: string, changes: string[]) {
    this.expect(changes.length === 0 ? name : `${name} (changed: ${changes.join(', ')})`, changes.length === 0);
  }

  requireUnchanged(name: string, changes: string[]) {
    this.expectUnchanged(name, changes);
    if (changes.length > 0) throw Error('The check ended at its first failure');
  }

  /** For what makes the next step unsafe when it is wrong. */
  require(name: string, isPassed: boolean) {
    this.expect(name, isPassed);
    if (!isPassed) throw Error('The check ended at its first failure');
  }

  requireConfirmed(name: string, isConfirmed: boolean) {
    this.results.push({ name, isPassed: isConfirmed, source: 'person' });
    if (!isConfirmed) throw Error('The person ended the check');
  }

  failed() {
    return this.results.filter(({ isPassed }) => !isPassed).map(({ name }) => name);
  }
}
