import type { ExplorationMap, SessionSummary, StartedAction, Tester } from '@probe/contract';
import { reviewSession } from '../review/session-review.ts';
import { UnusedControls } from '../exploration/unused-controls.ts';
import { type BrowserState, findTokens } from '../browser/browser-state.ts';
import type { Store } from '../storage/store.ts';
import { SessionText } from './session-text.ts';
import { TesterRun, type TesterRunOptions } from '../tester/tester-run.ts';

const LIMIT_CHECK_INTERVAL_MS = 250;

type EndReason = NonNullable<SessionSummary['endReason']>;

/** What testers need besides what the session itself provides. */
export type TesterEnvironment = Omit<
  TesterRunOptions,
  | 'session'
  | 'tester'
  | 'task'
  | 'readSignInState'
  | 'listSignInTokens'
  | 'store'
  | 'map'
  | 'unusedControls'
  | 'maskUserText'
  | 'maskTypedSecrets'
  | 'onSecretTyped'
  | 'onChange'
  | 'onEnd'
  | 'listRuns'
>;

export interface ActiveSessionOptions {
  session: SessionSummary;
  map: ExplorationMap;
  store: Store;
  /** Unmasked per-tester tasks keyed by tester ID. */
  testerTasks?: Map<string, string>;
  environment: TesterEnvironment;
  /** All testers ended. */
  onSessionEnd: () => void;
  onTesterEnd: (run: TesterRun) => void;
}

/** A session whose testers have not all ended: enforces its limits and closes it after the last one. */
export class ActiveSession {
  readonly session: SessionSummary;
  readonly runs: TesterRun[];
  /** By ID of the user. Filled before the testers start. */
  readonly signInStates = new Map<string, BrowserState>();
  private readonly options: ActiveSessionOptions;
  private readonly text: SessionText;
  private readonly unusedControls = new UnusedControls();
  /** What clients show of each tester at this moment. */
  private readonly latestActions = new Map<string, StartedAction>();
  private readonly limitTimer: NodeJS.Timeout;
  private endedRunCount = 0;
  private endReason: EndReason = 'completed';

  constructor(options: ActiveSessionOptions) {
    this.options = options;
    this.session = options.session;
    this.text = new SessionText(options.session, options.store);
    this.runs = options.session.testers.map((tester) => this.createRun(tester));
    this.limitTimer = setInterval(() => this.enforceLimits(), LIMIT_CHECK_INTERVAL_MS);
  }

  areAllStopped() {
    return this.runs.every((run) => run.isStopped);
  }

  private createRun(tester: Tester): TesterRun {
    const { session, map, store, environment, testerTasks } = this.options;
    const run: TesterRun = new TesterRun({
      ...environment,
      session,
      tester,
      task: testerTasks?.get(tester.id) ?? tester.task ?? '',
      store,
      map,
      unusedControls: this.unusedControls,
      readSignInState: () => (tester.signInId ? this.signInStates.get(tester.signInId) : undefined),
      listSignInTokens: () => [...this.signInStates.values()].flatMap(findTokens),
      maskUserText: (text) => this.text.mask(text),
      maskTypedSecrets: (text) => this.text.maskTyped(text),
      onSecretTyped: (secret) => this.forgetSecret(secret),
      publishAction: (_, action) => this.publishAction(action),
      onChange: () => {
        store.saveSession(session);
        this.enforceLimits();
      },
      onEnd: (reason) => this.handleRunEnd(run, reason),
      listRuns: () => this.runs,
    });
    return run;
  }

  private publishAction(action: StartedAction) {
    this.latestActions.set(action.testerId, action);
    this.options.environment.publishAction(this.session.id, action);
  }

  /** Clients may still show what a tester said before anybody knew that it was a password. */
  private forgetSecret(secret: string) {
    this.text.forgetSecret(secret);
    for (const run of this.runs) run.addSharedSecret(secret);
    for (const action of this.latestActions.values()) {
      const target = this.text.maskTyped(action.target);
      const remark = this.text.maskTyped(action.remark);
      if (target !== action.target || remark !== action.remark) this.publishAction({ ...action, target, remark });
    }
  }

  private handleRunEnd(run: TesterRun, reason: EndReason) {
    if (reason !== 'completed') this.endReason = reason;
    this.endedRunCount++;
    try {
      if (this.endedRunCount === this.runs.length) this.end();
      else this.options.store.saveSession(this.session);
    } finally {
      this.options.onTesterEnd(run);
    }
  }

  private end() {
    const { session, store, map, onSessionEnd } = this.options;
    clearInterval(this.limitTimer);
    session.endedAt = Date.now();
    session.endReason = this.endReason;
    try {
      session.review = reviewSession(session, store.list('events', session.id), map);
    } catch {
      session.review = [];
    }
    store.saveSession(session);
    onSessionEnd();
  }

  private enforceLimits() {
    const limit = this.findReachedLimit();
    if (limit) {
      for (const run of this.runs) void run.stop(limit);
      return;
    }
    for (const run of this.runs) if (!run.isStopped && run.hasReachedTimeLimit()) void run.stop('time-limit');
  }

  private findReachedLimit(): EndReason | null {
    const { billing, budgetUsd, maxTokens, testers } = this.session;
    const mayCostMoney = billing === 'api' || billing === 'unknown';
    if (mayCostMoney && totalCostUsd(testers) >= budgetUsd) return 'budget';
    if (typeof maxTokens === 'number' && totalTokens(testers) >= maxTokens) return 'token-limit';
    return null;
  }
}

function totalCostUsd(testers: Tester[]) {
  return testers.reduce((total, { usage }) => total + usage.costUsd, 0);
}

/** Cached input counts too, because plans meter it. */
function totalTokens(testers: Tester[]) {
  return testers.reduce(
    (total, { usage }) => total + usage.inputTokens + usage.outputTokens + usage.cacheReadTokens,
    0,
  );
}
