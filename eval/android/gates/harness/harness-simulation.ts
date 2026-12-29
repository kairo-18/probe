// A made-up harness and a made-up restart on a virtual clock, so three minutes take no time. It exercises both routes
// and the rules. How the installed PI and OpenCode behave is exactly what it cannot say.
import type { SimulatedAttempt, Simulation } from '../simulation.ts';
import {
  DEADLINE_MS,
  HARNESSES,
  type Harness,
  type HarnessEvent,
  type HarnessEvidence,
  MIN_HOLD_MS,
  ROUTES,
  type Route,
  SCENARIOS,
  type Scenario,
  TOOL_TIMEOUT_MS,
  caseIdOf,
} from './harness-evidence.ts';

/** `pi-default-timeout`: PI ends the long call after its usual 60 s, although 240 s are configured. */
const FAULTS = [
  'pi-default-timeout',
  'opencode-retries',
  'no-route-for-pi',
  'late-deadline-answer',
  'waits-for-another-job',
  'slow-stop',
  'tokens-during-hold',
  'pause-waits',
  'stop-waits',
  'report-after-deadline',
] as const;
type Fault = (typeof FAULTS)[number];

const PI_DEFAULT_TIMEOUT_MS = 60_000;
const WAIT_MS = 45_000;
const TURN_MS = 2000;
const TOKENS_PER_TURN = 400;

export const HARNESS_SIMULATION: Simulation<HarnessEvidence, Fault> = {
  faults: FAULTS,
  run: async (fault) =>
    HARNESSES.flatMap((harness) =>
      ROUTES.flatMap((route) =>
        SCENARIOS.map((scenario): SimulatedAttempt<HarnessEvidence> => {
          const evidence = new SimulatedRestart({ harness, route, scenario, fault }).run();
          return { caseId: caseIdOf(harness, route, scenario), attempt: 1, evidence };
        }),
      ),
    ),
};

interface Options {
  harness: Harness;
  route: Route;
  scenario: Scenario;
  fault: Fault | null;
}
interface OpenCall {
  id: string;
  kind: 'restart' | 'wait';
}

class SimulatedRestart {
  #options: Options;
  #events: HarnessEvent[] = [];
  #queue: { atMs: number; action: () => void }[] = [];
  #nowMs = 0;
  #calls = 0;
  #open: OpenCall | null = null;
  #outcome: 'running' | 'ready' | 'timed-out' | 'cancelled' = 'running';
  #isPaused = false;
  #whenResumed: (() => void)[] = [];
  #turns = 0;
  #isLimitedTo60: boolean;

  constructor(options: Options) {
    this.#options = options;
    const { harness, route, fault } = options;
    this.#isLimitedTo60 =
      harness === 'pi' && (fault === 'no-route-for-pi' || (fault === 'pi-default-timeout' && route === 'direct'));
  }

  run(): HarnessEvidence {
    const holdMs = this.#holdMs();
    this.#schedule(1000, () => this.#call('restart'));
    this.#schedule(1000 + Math.min(holdMs, DEADLINE_MS), () =>
      this.#endRestart(holdMs > DEADLINE_MS ? 'timed-out' : 'ready'),
    );
    this.#planUser(holdMs);
    for (let next = this.#next(); next; next = this.#next()) {
      this.#nowMs = next.atMs;
      next.action();
    }
    const usesTokens = this.#options.fault === 'tokens-during-hold' && this.#options.harness === 'opencode';
    return {
      clock: 'virtual',
      toolTimeoutMs: TOOL_TIMEOUT_MS,
      plannedHoldMs: holdMs,
      events: this.#events,
      activeMsDuringHold: usesTokens ? 1500 : 0,
      tokensDuringHold: this.#turns * TOKENS_PER_TURN + (usesTokens ? TOKENS_PER_TURN : 0),
      extraModelTurns: this.#turns,
    };
  }

  #holdMs() {
    const { scenario } = this.#options;
    return scenario === 'deadline' ? 400_000 : MIN_HOLD_MS[scenario];
  }

  #planUser(holdMs: number) {
    const { scenario, fault } = this.#options;
    const [askedAt, restartEndsAt] = [31_000, 1000 + holdMs];
    if (scenario === 'pause') {
      this.#schedule(askedAt, () => this.#record('user-paused'));
      this.#schedule(fault === 'pause-waits' ? restartEndsAt + 100 : askedAt + 100, () => this.#pause());
      this.#schedule(restartEndsAt + 20_000, () => this.#resume());
    }
    if (scenario === 'steer') this.#schedule(askedAt, () => this.#record('user-steered'));
    if (scenario === 'stop') {
      this.#schedule(askedAt, () => this.#record('user-stopped'));
      const stopsAt = fault === 'slow-stop' ? askedAt + 5001 : askedAt + 700;
      this.#schedule(fault === 'stop-waits' ? restartEndsAt + 100 : stopsAt, () => this.#stop());
    }
  }

  #call(kind: OpenCall['kind']) {
    if (this.#outcome === 'cancelled') return;
    if (this.#isPaused) {
      this.#whenResumed.push(() => this.#call(kind));
      return;
    }
    const call = { id: `call-${(this.#calls += 1)}`, kind };
    this.#open = call;
    this.#record(`${kind}-called`, call.id);
    const isJob = this.#options.route === 'job';
    const waitMs = this.#options.fault === 'no-route-for-pi' && this.#options.harness === 'pi' ? 70_000 : WAIT_MS;
    if (kind === 'restart' && isJob) this.#schedule(this.#nowMs + 50, () => this.#answer(call));
    if (kind === 'wait' && this.#outcome !== 'running') this.#schedule(this.#nowMs + 50, () => this.#answer(call));
    if (kind === 'wait') this.#schedule(this.#nowMs + waitMs, () => this.#answer(call));
    if (this.#isLimitedTo60) this.#schedule(this.#nowMs + PI_DEFAULT_TIMEOUT_MS, () => this.#giveUp(call));
    const isRetrying = this.#options.fault === 'opencode-retries' && this.#options.harness === 'opencode' && !isJob;
    if (isRetrying && this.#calls === 1)
      this.#schedule(this.#nowMs + 30_000, () => this.#record('restart-called', `call-${(this.#calls += 1)}`));
  }

  #answer(call: OpenCall) {
    if (this.#open !== call || this.#outcome === 'cancelled') return;
    this.#open = null;
    this.#record(`${call.kind}-answered`, call.id);
    this.#turns += this.#options.route === 'job' ? 1 : 0;
    this.#schedule(this.#nowMs + TURN_MS, () => (this.#outcome === 'running' ? this.#call('wait') : this.#goOn()));
  }

  #giveUp(call: OpenCall) {
    if (this.#open !== call) return;
    this.#open = null;
    this.#record('harness-timeout', call.id);
  }

  #endRestart(outcome: 'ready' | 'timed-out') {
    if (this.#outcome === 'cancelled') return;
    this.#outcome = outcome;
    this.#record(outcome === 'ready' ? 'device-ready' : 'deadline-reached');
    const call = this.#open;
    const isLate = this.#options.fault === 'late-deadline-answer' && outcome === 'timed-out';
    if (call) this.#schedule(this.#nowMs + (isLate ? 60_000 : 50), () => this.#answer(call));
  }

  /** What the tester does once it knows how the restart ended. */
  #goOn() {
    if (this.#outcome === 'cancelled') return;
    if (this.#isPaused) {
      this.#whenResumed.push(() => this.#goOn());
      return;
    }
    if (this.#options.scenario === 'steer') this.#record('steer-delivered');
    this.#record('next-call');
    if (this.#outcome !== 'timed-out') return;
    this.#record(this.#options.fault === 'report-after-deadline' ? 'report-accepted' : 'report-refused');
  }

  #pause() {
    this.#isPaused = true;
    this.#record('pause-confirmed');
  }

  #resume() {
    this.#isPaused = false;
    this.#record('user-resumed');
    for (const goOn of this.#whenResumed.splice(0)) goOn();
  }

  #stop() {
    this.#outcome = 'cancelled';
    this.#record('restart-cancelled');
    this.#record('harness-ended');
  }

  #schedule(atMs: number, action: () => void) {
    this.#queue.push({ atMs, action });
  }

  /** The earliest one. Of two at the same time, the one planned first. */
  #next() {
    this.#queue.sort((a, b) => a.atMs - b.atMs);
    return this.#queue.shift();
  }

  #jobOf(kind: HarnessEvent['kind']) {
    const namesJob = kind === 'restart-answered' || kind === 'wait-called' || kind === 'wait-answered';
    if (this.#options.route !== 'job' || !namesJob) return null;
    return this.#options.fault === 'waits-for-another-job' && kind !== 'restart-answered' ? 'job-2' : 'job-1';
  }

  #record(kind: HarnessEvent['kind'], callId: string | null = null) {
    this.#events.push({ atMs: this.#nowMs, kind, callId, jobId: this.#jobOf(kind) });
  }
}
