import type { TesterRun } from '../tester/tester-run.ts';

const MAX_ACTIVE_TESTERS = 6;

/** Starts testers in order, and keeps the number that run at once within what a computer can take. */
export class TesterStartQueue {
  private readonly waiting: TesterRun[] = [];
  private readonly active = new Set<TesterRun>();
  private readonly starting = new Set<Promise<void>>();
  private readonly shutdown: AbortSignal;

  constructor(shutdown: AbortSignal) {
    this.shutdown = shutdown;
  }

  add(runs: TesterRun[]) {
    this.waiting.push(...runs);
    this.startNext();
  }

  /** Frees the place of a tester that ended. */
  release(run: TesterRun) {
    this.active.delete(run);
  }

  startNext() {
    while (!this.shutdown.aborted && this.active.size < MAX_ACTIVE_TESTERS && this.waiting.length) {
      const run = this.waiting.shift()!;
      if (!run.isStopped) this.start(run);
    }
  }

  /** Waits for the starts in progress, whatever their outcome. */
  async settled() {
    await Promise.allSettled(this.starting);
  }

  private start(run: TesterRun) {
    this.active.add(run);
    const start = run.start().catch((error) => run.fail(String(error)));
    this.starting.add(start);
    void start.finally(() => this.starting.delete(start));
  }
}
