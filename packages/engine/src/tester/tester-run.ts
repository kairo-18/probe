import type {
  ExplorationMap,
  Finding,
  ModelInfo,
  SessionSummary,
  Settings,
  StartedAction,
  SteerNote,
  Tester,
} from '@probe/contract';
import type { BrowserTab, OpenTarget } from '../browser/browser-tab.ts';
import type { IsolatedProbeHost } from '../browser/read-only-tab.ts';
import type { UnusedControls } from '../exploration/unused-controls.ts';
import type { HarnessAdapter, HarnessSession } from '../harness/harness-adapter.ts';
import type { BrowserState } from '../browser/browser-state.ts';
import type { Store } from '../storage/store.ts';
import { type AcceptedReport, BugReporter } from './bug-reporter.ts';
import { ExplorationGuide } from './exploration-guide.ts';
import { accountIdOf } from '../shared/made-up-account.ts';
import { firstPrompt, systemPrompt } from './prompts.ts';
import { ScreenRecorder } from './screen-recorder.ts';
import { StepExecutor } from './step-executor.ts';
import { StepHistory } from './step-history.ts';
import { elapsedMs, setTesterStatus } from './tester-clock.ts';

const MAX_NUDGES = 3;
const MINUTE_MS = 60_000;

/** The tester gets a note as typed. The stored copy is masked. */
interface TypedNote {
  note: SteerNote;
  typedText: string;
}

type EndReason = NonNullable<SessionSummary['endReason']>;

export interface TesterRunOptions {
  session: SessionSummary;
  tester: Tester;
  store: Store;
  /** Shared by all testers of the session. */
  map: ExplorationMap;
  /** Shared by all testers of the session. */
  unusedControls: UnusedControls;
  settings: Settings;
  /** Instructions as typed. `session.instructions` is the masked copy that is stored. */
  instructions: string;
  /** Unmasked per-tester task, if any. `tester.task` is the masked copy that is stored. */
  task: string;
  adapter: HarnessAdapter;
  model: ModelInfo;
  engineUrl: string;
  openTarget: OpenTarget;
  publishFrame: (testerId: string, jpeg: Buffer) => void;
  publishAction: (sessionId: string, action: StartedAction) => void;
  readSignInState: () => BrowserState | undefined;
  /** Of every user of the session: the app may show one user what belongs to another. */
  listSignInTokens: () => string[];
  /** What may be stored of something the user wrote. */
  maskUserText: (text: string) => string;
  /** Hides what any tester of the session typed as a secret. */
  maskTypedSecrets: (text: string) => string;
  /** The tester is about to type a password or card number. */
  onSecretTyped: (secret: string) => void;
  /** The tester changed. */
  onChange: () => void;
  onEnd: (reason: EndReason) => void;
  /** Every run of the session, this one included. */
  listRuns: () => TesterRun[];
  verifyFinding: (report: AcceptedReport) => Promise<Finding>;
}

/** One tester from start to end: its browser tab, its model session, and the gate every tool call passes. */
export class TesterRun {
  readonly tester: Tester;
  readonly session: SessionSummary;
  /** Identifies this tester's MCP endpoint (non-secret path segment). */
  readonly mcpPathId = crypto.randomUUID();
  /** Authenticates this tester's MCP endpoint (stays in env, never written to disk). */
  readonly mcpToken = crypto.randomUUID();
  private readonly options: TesterRunOptions;
  private readonly lifetime = new AbortController();
  private probeAbort = new AbortController();
  private readonly history = new StepHistory();
  private readonly guide: ExplorationGuide;
  private readonly queuedNotes: TypedNote[] = [];

  private tab?: BrowserTab;
  private harness?: HarnessSession;
  private recorder?: ScreenRecorder;
  private steps?: StepExecutor;

  private isPaused = false;
  private isStepRunning = false;
  private nudgeCount = 0;
  /** Resolves when the tool call in flight is done. Calls run one at a time. */
  private lastCall = Promise.resolve();
  /** Set as soon as stopping begins. */
  private stopping?: Promise<void>;

  constructor(options: TesterRunOptions) {
    this.options = options;
    this.tester = options.tester;
    this.session = options.session;
    this.guide = new ExplorationGuide(options.session.id, options.store, options.map, () => this.listPeers());
  }

  get isStopped() {
    return !!this.stopping;
  }

  hasReachedTimeLimit() {
    return elapsedMs(this.tester) >= this.session.maxMinutes * MINUTE_MS;
  }

  // ---------- lifecycle ----------

  async start() {
    const { signal } = this.lifetime;
    const tab = await this.openTab();
    this.tab = tab;
    if (signal.aborted) return tab.close();
    this.prepareSteps(tab);

    this.harness = await this.startHarness();
    if (signal.aborted) return this.harness.dispose();

    this.recorder!.startLiveCapture();
    if (!this.isPaused) await this.beginExploring();
  }

  /** Shares a secret typed by another tester so this tab masks it too. */
  addSharedSecret(secret: string) {
    this.tab?.mask.secretValues.add(secret);
  }

  async pause() {
    if (this.isPaused || this.hasEnded()) return;
    this.isPaused = true;
    this.probeAbort.abort();
    await this.lastCall;
    if (this.hasEnded() || !this.isPaused) return;
    this.setStatus('paused', 'Paused');
    await this.harness?.abort();
  }

  async resume() {
    if (!this.isPaused || this.hasEnded()) return;
    this.isPaused = false;
    this.probeAbort = new AbortController();
    this.setStatus('running', 'Continuing');
    if (!this.harness) return;
    if (!this.history.events.length) return this.beginExploring();
    await this.harness.prompt('Continue from the current page. ' + this.takeQueuedNotes());
  }

  stop(reason: EndReason, message?: string) {
    this.stopping ??= this.shutDown(reason, message);
    return this.stopping;
  }

  /** Ends the tester with a reason a person can act on. */
  fail(error: string) {
    const message = this.tab?.mask.maskText(error) ?? error;
    const summary = message.split('\n')[0]!.slice(0, 300);
    if (/quota|usage.limit|limit.reached|insufficient.credit|hit your (?:session )?limit/i.test(message))
      return this.stop('usage-limit', 'Usage limit reached. ' + summary);
    const isAuthError = /401|auth|sign.in|unauthorized/i.test(message);
    return this.stop('error', (isAuthError ? 'Authentication failed. ' : '') + summary);
  }

  private async shutDown(reason: EndReason, message?: string) {
    this.recorder?.stopLiveCapture();
    this.isPaused = true;
    this.probeAbort.abort();
    setTesterStatus(this.tester, finalStatus(reason), message || reason);
    this.tester.statusReason = message ?? (reason === 'completed' ? null : reason);

    const harnessDisposed = this.harness?.dispose();
    // Without a session yet, aborting is what stops the harness from starting.
    if (!this.harness) this.lifetime.abort();
    await Promise.allSettled([harnessDisposed, this.tab?.close()]);
    this.lifetime.abort();
    this.options.onEnd(reason);
  }

  private hasEnded() {
    return this.lifetime.signal.aborted || this.isStopped;
  }

  private setStatus(status: Tester['status'], currentActivity: string) {
    setTesterStatus(this.tester, status, currentActivity);
    this.options.onChange();
  }

  // ---------- starting ----------

  private openTab() {
    const { session, tester, settings, store, task } = this.options;
    const isRecording = () => !this.lifetime.signal.aborted && !this.isPaused;
    return this.options.openTarget({
      targetUrl: session.targetUrl,
      viewport: tester,
      localOnly: settings.localOnly,
      instructions: [session.instructions, task].filter(Boolean).join('\n'),
      blockedPaths: session.blockedPaths,
      saveBodies: settings.saveBodies,
      maskSecrets: settings.maskSecrets,
      signInState: this.options.readSignInState(),
      secretTokens: this.options.listSignInTokens(),
      onSecretTyped: this.options.onSecretTyped,
      onRequest: (request) => {
        if (isRecording()) store.saveNetworkEntry(session.id, { ...request, ...this.timelinePosition() });
      },
      onConsoleMessage: (message) => {
        if (isRecording()) store.saveConsoleEntry(session.id, { ...message, ...this.timelinePosition() });
      },
    });
  }

  private prepareSteps(tab: BrowserTab) {
    const { session, tester, store, map, settings, publishFrame, publishAction } = this.options;
    const { history, guide } = this;
    const isStopped = () => this.isStopped;
    this.recorder = new ScreenRecorder({
      session,
      tester,
      tab,
      store,
      recordVideo: settings.recordVideo,
      publishFrame,
      mayCaptureLive: () => !this.isStepRunning && !this.isPaused && history.events.length > 0,
      isStopped,
    });
    const isolatedProbe: IsolatedProbeHost = {
      openTarget: this.options.openTarget,
      baseTabOptions: () => ({
        targetUrl: session.targetUrl,
        localOnly: settings.localOnly,
        instructions: [session.instructions, this.options.task].filter(Boolean).join('\n'),
        blockedPaths: session.blockedPaths,
        saveBodies: false,
        maskSecrets: settings.maskSecrets,
        signInState: this.options.readSignInState(),
        secretTokens: this.options.listSignInTokens(),
      }),
      signal: () => this.probeAbort.signal,
    };
    const reporter = new BugReporter({
      session,
      tester,
      store,
      tab,
      history,
      plannedReplays: settings.verifyReplays,
      accountId: accountIdOf(tester, [this.options.instructions, this.options.task].join('\n')),
      isolatedProbe,
    });
    this.steps = new StepExecutor({
      session,
      tester,
      instructions: [this.options.instructions, this.options.task].join('\n'),
      store,
      map,
      unusedControls: this.options.unusedControls,
      tab,
      history,
      guide,
      recorder: this.recorder,
      reporter,
      isolatedProbe,
      maskUserText: this.options.maskUserText,
      maskTypedSecrets: this.options.maskTypedSecrets,
      isStopped,
      onActionStarted: (action) => publishAction(session.id, action),
      onFinding: (report) => this.verifyInBackground(report),
      onStepDone: (activity) => this.setStatus('running', activity),
    });
  }

  private startHarness() {
    const { adapter, model, tester, engineUrl } = this.options;
    const { signal } = this.lifetime;
    return adapter.start({
      model,
      systemPrompt: systemPrompt(tester, this.session.targetUrl),
      title: 'Probe ' + tester.name,
      mcpUrl: engineUrl + '/mcp/' + this.mcpPathId,
      mcpToken: this.mcpToken,
      signal,
      onUsage: (usage) => {
        if (signal.aborted) return;
        tester.usage = usage;
        this.options.onChange();
      },
      onIdle: () => {
        if (!signal.aborted && !this.isPaused) void this.nudge().catch((error) => this.fail(String(error)));
      },
      onFailure: (reason) => void this.fail(reason),
      onThrottled: (waitMs) => {
        if (signal.aborted || this.isPaused) return;
        tester.throttledMs = (tester.throttledMs ?? 0) + waitMs;
        this.setStatus('running', "Waiting for the model provider's rate limit");
      },
    });
  }

  private async beginExploring() {
    const { session, tester, instructions, task } = this.options;
    this.setStatus('running', 'Starting exploration');
    const knowledge = this.guide.describeSessionKnowledge();
    await this.harness!.prompt(firstPrompt(session, tester, instructions, knowledge, this.takeQueuedNotes(), task));
  }

  /** The model ended its turn without calling finish. */
  private async nudge() {
    if (this.nudgeCount++ >= MAX_NUDGES) return this.stop('completed');
    await this.harness?.prompt('Continue testing, or call finish. ' + this.guide.describeSessionKnowledge());
  }

  // ---------- tool calls ----------

  /** The gate: calls run one at a time, and are refused after a stop, a pause or the time limit. */
  callTool(name: string, args: Record<string, unknown>) {
    const result = this.lastCall.then(() => this.runToolCall(name, args));
    this.lastCall = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private async runToolCall(name: string, args: Record<string, unknown>) {
    if (this.isPaused || this.isStopped || !this.steps || this.tester.status !== 'running')
      throw Error('Paused or stopped');
    if (this.hasReachedTimeLimit()) {
      void this.stop('time-limit');
      throw Error('Time limit reached');
    }
    this.isStepRunning = true;
    try {
      const result = await this.steps.execute(name, args);
      if (name === 'finish' && this.didLastStepSucceed()) this.stopAfterAnswering();
      return result;
    } finally {
      this.isStepRunning = false;
    }
  }

  private didLastStepSucceed() {
    return !!this.history.lastEvent?.ok;
  }

  /** Lets the answer to the last call reach the harness first. */
  private stopAfterAnswering() {
    setImmediate(() => void this.stop('completed'));
  }

  private verifyInBackground(report: AcceptedReport) {
    this.options
      .verifyFinding(report)
      .then((verified) => this.steps!.announceVerdict(verified))
      .catch(() => {});
  }

  // ---------- messages from the user ----------

  async steer(text: string) {
    if (this.hasEnded()) throw Error('Tester has stopped');
    const note: SteerNote = {
      ...this.timelinePosition(),
      text: this.options.maskUserText(text),
      status: 'queued',
    };
    const typedNote = { note, typedText: text };
    if (this.isPaused || !this.harness) this.queuedNotes.push(typedNote);
    else {
      await this.harness.steer(text);
      note.status = 'applied';
    }
    this.saveNote(typedNote);
    return note;
  }

  /** Masks again: a tester may have typed the password since the note was written. */
  private saveNote({ note, typedText }: TypedNote) {
    note.text = this.options.maskUserText(typedText);
    this.options.store.saveSteerNote(this.session.id, note);
  }

  /** The notes that waited for the next prompt, now marked as applied. */
  private takeQueuedNotes() {
    const notes = this.queuedNotes.splice(0);
    for (const typedNote of notes) {
      typedNote.note.status = 'applied';
      this.saveNote(typedNote);
    }
    return notes.map(({ typedText }) => typedText).join('\n');
  }

  // ---------- helpers ----------

  /** Where something that happens now belongs: the step in progress, or the last one. */
  private timelinePosition() {
    const { nextStepNumber } = this.history;
    return {
      id: crypto.randomUUID(),
      testerId: this.tester.id,
      k: Math.max(0, this.isStepRunning ? nextStepNumber : nextStepNumber - 1),
      t: elapsedMs(this.tester),
    };
  }

  private listPeers() {
    return this.options
      .listRuns()
      .filter((run) => run !== this && run.guide.currentRoute && !run.isStopped)
      .map((run) => ({ name: run.tester.name, currentRoute: run.guide.currentRoute }));
  }
}

function finalStatus(reason: EndReason): Tester['status'] {
  if (reason === 'completed') return 'done';
  return reason === 'error' || reason === 'usage-limit' ? 'failed' : 'stopped';
}
