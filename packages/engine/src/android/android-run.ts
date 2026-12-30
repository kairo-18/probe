import { ZodError } from 'zod';
import { wrapUntrusted } from '../safety/untrusted-content.ts';
import type {
  AndroidAction,
  AndroidJourney,
  ModelInfo,
  ProbeEvent,
  ReviewNote,
  SessionSummary,
  SteerNote,
  Tester,
} from '@probe/contract';
import type { HarnessSession } from '../harness/harness-adapter.ts';
import type { SessionManagerOptions } from '../sessions/session-manager.ts';
import { elapsedMs, setTesterStatus } from '../tester/tester-clock.ts';
import { NOT_SENT, isAppGone } from './driver/device-error.ts';
import { describeScreen } from './describe-screen.ts';
import { ControlRefused, guardFor } from './guarded-controls.ts';
import type { AndroidDevice, AndroidNode, AndroidScreen } from './device.ts';
import { asksForPresence, controlsNamed, findControl, namesOf, withoutNumber } from './journey/find-control.ts';
import { AndroidRunner, isScroll } from './journey/run.ts';
import { isReworded } from './journey/reworded.ts';
import { digestStart } from './journey/start-screen.ts';
import { isSameScreen } from './journey/screen-changes.ts';
import { ChangedByItself, NoVisibleEffect, StillChanging } from './journey/unsettled.ts';
import { checkTextTool, checkVisibleTool, cleanText, MAX_ACTIONS, swipe, tap, type } from './inputs.ts';
import { createRecording, describeAction } from './recording.ts';
import { androidPromptFor, androidTools } from './tools.ts';
import { describeStep, makeAndroidFinding, verifyAndroid } from './verification.ts';

/** Each one is replayed from a clean start, which takes minutes. */
const MAX_FINDINGS = 5;
const MAX_RESTARTS = 8;
const STEPS_WITHOUT_CHECK = 12;
/** Before a path gets too long to replay. */
const LAST_STEPS = 12;
/** A step needs a second or two of thought. One stuck request would otherwise take a third of the run. */
const LONGEST_SILENCE_MS = 120_000;
/** Of the time, for the checks that are still open. */
const LAST_PART = 0.3;

export class AndroidRun {
  readonly tester: Tester;
  readonly session: SessionSummary;
  readonly mcpPathId = crypto.randomUUID();
  readonly mcpToken = crypto.randomUUID();
  readonly tools = androidTools;
  private readonly services: SessionManagerOptions;
  private readonly controller: AbortController;
  private readonly signal: AbortSignal;
  private readonly recording: ReturnType<typeof createRecording>;
  private readonly runner: AndroidRunner;
  /** Since the last clean start, so they lead to the current screen. */
  private actions: AndroidAction[] = [];
  private readonly findingIds: string[] = [];
  private restarts = 0;
  private firstScreen = '';
  /** An action without effect is not in the journey, so what follows from it cannot be replayed. */
  private ignoredAction?: AndroidAction;
  /** It led out of the app, or to a screen that is not read, and Probe went back. */
  private hasRetreated = false;
  /** Buttons that did nothing each time, with how often and where. */
  private readonly deadButtons = new Map<
    string,
    { action: AndroidAction; count: number; event?: ProbeEvent; isButton: boolean }
  >();
  /** Texts that were missing once. */
  private readonly askedAgain = new Set<string>();
  /** What Probe would not use, by the reason. */
  private readonly refusals = new Map<string, string[]>();
  /** What a developer has to look at without a verdict. */
  private readonly notes: ReviewNote[] = [];
  /** What the tester is trying, until it is recorded. */
  private attempt?: { action: AndroidAction; startedAt: number };
  private readonly turn = Promise.withResolvers<void>();
  private harness?: HarnessSession;
  private paused?: ReturnType<typeof Promise.withResolvers<void>>;
  private activityBeforePause = '';
  private screen?: AndroidScreen;
  private pending?: Promise<string>;
  private checked = false;
  private stepsSinceCheck = 0;
  private isTimeAnnounced = false;
  /** That the path since the last start is getting too long. */
  private isEndAnnounced = false;
  private finished = false;
  private reason: SessionSummary['endReason'] = null;
  private done = Promise.resolve();

  constructor(
    services: SessionManagerOptions,
    session: SessionSummary,
    device: AndroidDevice,
    controller: AbortController,
  ) {
    this.session = session;
    this.services = services;
    this.controller = controller;
    this.tester = session.testers[0]!;
    this.signal = AbortSignal.any([controller.signal, services.shutdown]);
    this.recording = createRecording(session, this.tester, services);
    this.runner = new AndroidRunner(device, this.signal, () => this.checkpoint());
  }

  start(device: AndroidDevice, journey?: AndroidJourney, model?: ModelInfo) {
    this.done = this.run(device, journey, model);
    return this.done;
  }

  private async run(device: AndroidDevice, journey?: AndroidJourney, model?: ModelInfo) {
    const { session, signal, tester } = this;
    const { store } = this.services;
    const limit = setInterval(() => {
      if (elapsedMs(tester) >= session.maxMinutes * 60_000) this.endAtLimit('time-limit', !!journey);
    }, 500);
    signal.addEventListener(
      'abort',
      () => {
        this.turn.resolve();
        this.paused?.resolve();
      },
      { once: true },
    );
    try {
      setTesterStatus(tester, 'running', 'Opening Android app');
      store.saveSession(session);
      await this.openApp();
      if (journey) {
        for (const action of journey.actions) await this.perform(action);
        await this.check(journey.check);
      } else if (model) await this.explore(model);
      clearInterval(limit);
      await this.checkpoint();
      for (const id of this.findingIds) await this.replay(id);
    } catch (error) {
      if (!signal.aborted) {
        this.reason = 'error';
        tester.statusReason =
          error instanceof Error ? cleanText(error.message).split('\n')[0]!.slice(0, 250) : 'Android test failed.';
      }
    } finally {
      clearInterval(limit);
      this.finished = true;
      this.reason ??= signal.aborted ? 'user-stopped' : 'completed';
      this.controller.abort();
      await this.pending?.catch(() => {});
      await device.close().catch(() => {
        this.reason = 'error';
        tester.statusReason = 'Unable to clean up the Android emulator.';
      });
      session.endedAt = Date.now();
      session.endReason = this.reason;
      this.markUnfinishedReplays();
      const status = this.reason === 'completed' ? 'done' : this.reason === 'error' ? 'failed' : 'stopped';
      setTesterStatus(tester, status, status === 'done' ? 'Finished' : tester.statusReason || 'Stopped');
      session.bugCount = store.countOpenBugs(session.id);
      this.noteDeadButtons();
      this.noteRefusals();
      session.review = this.notes;
      if (device.sites) session.androidSites = device.sites();
      store.saveSession(session);
    }
  }

  /** What the app shows can then come from elsewhere, and be another the next time. */
  private get hasOutsideData() {
    const { androidLocalPorts, androidHasInternet } = this.session;
    return !!androidLocalPorts || !!androidHasInternet;
  }

  private markUnfinishedReplays() {
    const { store } = this.services;
    for (const id of this.findingIds) {
      if (store.get('findings', id).verification !== 'Verifying') continue;
      store.updateFinding(id, (current) => {
        current.verification = 'Interrupted';
        current.runsText = 'Replay interrupted';
      });
    }
  }

  /** Every journey starts here, with the data of the app cleared. */
  private async openApp() {
    const startedAt = Date.now();
    this.actions = [];
    this.ignoredAction = undefined;
    this.hasRetreated = false;
    this.isEndAnnounced = false;
    this.screen = await this.runner.reset();
    this.firstScreen = digestStart(this.screen);
    await this.checkpoint();
    this.recording.save({ verb: 'open', target: this.session.android!.packageName, startedAt }, this.screen);
  }

  private async perform(action: AndroidAction) {
    await this.checkpoint();
    if (this.actions.length >= MAX_ACTIONS) throw Error('Android action limit reached.');
    const startedAt = Date.now();
    this.attempt = { action, startedAt };
    const box = targetOf(action) ? findControl(this.screen!, targetOf(action)!).box : null;
    this.recording.announce(action, box ?? null);
    this.screen = await this.runner.act(action);
    await this.checkpoint();
    this.actions.push(action);
    this.deadButtons.delete(JSON.stringify(action));
    this.attempt = undefined;
    this.recording.save({ ...describeAction(action), box, startedAt }, this.screen);
  }

  private async check(check: AndroidJourney['check'], title?: string) {
    await this.checkpoint();
    if (!this.actions.length && !this.ignoredAction) throw Error('Perform an action before checking its result.');
    const startedAt = Date.now();
    const { actual, matches, box } = this.runner.check(check);
    if (cleanText(actual) !== actual || actual.includes('[masked]')) throw Error('Cannot record a sensitive value.');
    const { ignoredAction } = this;
    const canReplay = matches || !ignoredAction;
    const event = this.recording.save(
      {
        verb: 'check',
        target: check.target,
        detail: actual,
        box,
        mismatch: !matches && canReplay,
        hasFailed: !canReplay,
        startedAt,
      },
      this.screen!,
    );
    this.checked = true;
    this.stepsSinceCheck = 0;
    if (matches) return 'Expected text matched.';
    if (ignoredAction) {
      const text = `${describeStep(ignoredAction)} ${this.hasRetreated ? 'led to something that Probe does not read' : 'changed nothing'}, and then ${describeMismatch(check, actual)}. Probe cannot replay this, so there is no verdict.`;
      this.note(text, event);
      return 'Mismatch noted, but not reported: an earlier action had no effect that a replay could check, so this cannot be replayed. Try again without that action if the app allows it.';
    }
    const { store, verifyReplays } = this.services;
    const journey = { actions: this.actions.slice(), check };
    const index = this.findingIds.length + 1;
    const finding = makeAndroidFinding(
      this.session,
      event,
      journey,
      actual,
      verifyReplays ?? store.settings.verifyReplays,
      { index, title: title && cleanText(title), start: this.hasOutsideData ? this.firstScreen : undefined },
    );
    store.saveNewFinding(finding);
    this.findingIds.push(finding.id);
    this.session.bugCount = index;
    return 'Mismatch recorded. Probe will replay it independently.';
  }

  private async replay(id: string) {
    const { store } = this.services;
    this.tester.now = 'Replaying the Android journey';
    store.saveSession(this.session);
    const finding = store.get('findings', id);
    const result = await verifyAndroid(this.runner, finding, finding.replays.planned, {
      guard: guardFor(this.session),
    });
    this.signal.throwIfAborted();
    store.updateFinding(id, (current) => Object.assign(current, result));
  }

  private async explore(model: ModelInfo) {
    const { harnesses, getEngineUrl, store } = this.services;
    const { signal, session, tester, turn } = this;
    let failed = false;
    this.harness = await harnesses.adapterFor(model.harness).start({
      model,
      systemPrompt: androidPromptFor({ isSignedIn: !!session.androidUser, hasInternet: !!session.androidHasInternet }),
      title: 'Probe ' + tester.name,
      signal,
      longestSilenceMs: LONGEST_SILENCE_MS,
      mcpUrl: getEngineUrl() + '/mcp/' + this.mcpPathId,
      mcpToken: this.mcpToken,
      onUsage: (usage) => {
        if (!signal.aborted) {
          tester.usage = usage;
          if (usage.inputTokens + usage.outputTokens + usage.cacheReadTokens >= session.maxTokens!)
            this.endAtLimit('token-limit');
          store.saveSession(session);
        }
      },
      onIdle: () => turn.resolve(),
      onThrottled: (waitMs) => {
        if (signal.aborted || this.paused) return;
        tester.throttledMs = (tester.throttledMs ?? 0) + waitMs;
        setTesterStatus(tester, 'running', "Waiting for the model provider's rate limit");
        store.saveSession(session);
      },
      onFailure: () => {
        failed = true;
        turn.resolve();
      },
    });
    try {
      await this.checkpoint();
      const prompt = session.instructions || 'Explore the Android app and check user-visible outcomes.';
      // A limit can end the turn before the harness has answered.
      await Promise.race([this.harness.prompt(prompt).then(() => turn.promise), turn.promise]);
      await this.pending;
      if (failed) throw Error('The Android tester harness failed.');
      if (!this.reason) await this.noteLostApp();
      if (!this.checked && !this.reason) throw Error('The Android tester finished without checking an outcome.');
    } finally {
      this.finished = true;
      await this.harness.dispose();
      this.harness = undefined;
    }
  }

  async callTool(name: string, args: Record<string, unknown>) {
    if (this.pending) return 'Wait for the previous action.';
    if (this.finished || this.signal.aborted) return 'This journey has ended.';
    this.pending = this.useToolOrRecover(name, args);
    try {
      return await this.pending;
    } catch (error) {
      if (this.signal.aborted) return 'This journey has ended.';
      this.cancel('error');
      this.tester.statusReason =
        'The Android app could not be brought back to a known state. ' + describeFailure(error);
      return 'Unable to go on safely.';
    } finally {
      this.pending = undefined;
    }
  }

  private async useToolOrRecover(name: string, args: Record<string, unknown>) {
    try {
      const answer = await this.useTool(name, args);
      return this.finished ? answer : answer + this.remind(name.startsWith('check_'));
    } catch (error) {
      return this.recover(error);
    }
  }

  /** A tester that only acts leaves nothing behind when its time is over. */
  private remind(isCheck: boolean) {
    if (!isCheck) this.stepsSinceCheck++;
    const leftMs = this.session.maxMinutes * 60_000 - elapsedMs(this.tester);
    if (!this.isTimeAnnounced && leftMs < this.session.maxMinutes * 60_000 * LAST_PART) {
      this.isTimeAnnounced = true;
      this.stepsSinceCheck = 0;
      const minutes = Math.max(1, Math.round(leftMs / 60_000));
      return `\nAbout ${minutes} min are left. Check the outcomes that are still open now, the most important first. Then finish.`;
    }
    if (this.actions.length >= MAX_ACTIONS - LAST_STEPS && !this.isEndAnnounced) {
      this.isEndAnnounced = true;
      this.stepsSinceCheck = 0;
      return `\nAfter ${LAST_STEPS} more steps the app starts again, and what you built up is gone. Check now what should be true.`;
    }
    if (this.stepsSinceCheck < STEPS_WITHOUT_CHECK) return '';
    this.stepsSinceCheck = 0;
    return `\n${STEPS_WITHOUT_CHECK} steps without a check. If the instructions or the app promise something about this screen, check it now.`;
  }

  private async useTool(name: string, args: Record<string, unknown>) {
    await this.checkpoint();
    if (name === 'finish') {
      this.finished = true;
      return 'Finished.';
    }
    // The app can have changed or ended while the tester was thinking.
    if (['read_screen', 'check_text', 'check_visible'].includes(name)) await this.runner.confirmScreen();
    if (name === 'check_text' || name === 'check_visible') return this.checkWhileExploring(name, args);
    if (this.actions.length >= MAX_ACTIONS && name !== 'read_screen') {
      await this.openApp();
      return `These were ${MAX_ACTIONS} steps since the last start, and a bug found now could not be replayed. The app was started again with cleared data, and your last call was not done.\n${describeScreen(this.screen!)}`;
    }
    if (name === 'tap' || name === 'hold') await this.performGuarded({ kind: name, ...tap.parse(args) });
    else if (name === 'type') await this.performGuarded({ kind: 'type', ...type.parse(args) });
    else if (name === 'swipe') await this.perform({ kind: 'swipe', ...swipe.parse(args) });
    else if (name === 'back') await this.perform({ kind: 'back' });
    else if (name !== 'read_screen') throw Error('Unknown Android tool.');
    return describeScreen(this.screen!);
  }

  /** Signing out, for example, can end the saved sign-in on the server too, and with it every replay. */
  private async performGuarded(action: AndroidAction) {
    try {
      guardFor(this.session)?.(action, this.screen!);
    } catch (error) {
      // Otherwise nobody would know why a part of the instructions was left out.
      if (error instanceof ControlRefused) this.rememberRefusal(error.message, targetOf(action)!);
      throw error;
    }
    await this.perform(action);
  }

  /**
   * A text can be missing because the tester is on the wrong screen, and every replay would confirm that. Only somebody
   * who knows what the screen is for can tell, so the tester has to say it twice.
   */
  private askAgain(text: string) {
    this.askedAgain.add(text);
    return `Nothing was recorded yet: ${JSON.stringify(text)} is not on this screen. Is this the screen that should show it? A home screen or menu often does not, and the app may have a screen of its own for it: then open that and check there. If this screen should show it, check it again now, and it is reported as a bug.\n${describeScreen(this.screen!)}`;
  }

  /** A tester often tries the same button by several names. */
  private rememberRefusal(reason: string, target: string) {
    const targets = this.refusals.get(reason) ?? [];
    const isKnown = targets.some((other) => other.toLowerCase() === target.toLowerCase());
    if (!isKnown) this.refusals.set(reason, [...targets, target]);
  }

  private noteRefusals() {
    for (const [reason, targets] of this.refusals) this.note(`${reason} Not used: ${targets.slice(0, 5).join(', ')}.`);
  }

  private async checkWhileExploring(name: string, args: Record<string, unknown>) {
    const { title, ...check } = name === 'check_text' ? checkTextTool.parse(args) : toPresenceCheck(args);
    // A control known only by the text that is wrong could not be found again once that text is corrected.
    if (
      !asksForPresence(check) &&
      controlsNamed(this.screen!, check.target).some((node) => !isNamedApartFromText(node, check.target))
    )
      return 'Nothing was checked. Name the control by its id or description, or use check_visible for a text.';
    const { matches } = this.runner.check(check);
    if (!matches && asksForPresence(check) && isReworded(this.screen!, check.target))
      return `Nothing was checked. All of these words are on the screen, but not as one text like this. Check one text exactly as read_screen shows it.\n${describeScreen(this.screen!)}`;
    if (!matches && asksForPresence(check) && !this.askedAgain.has(check.target)) return this.askAgain(check.target);
    const isOnlyNoted = !!this.ignoredAction;
    const answer = await this.check(check, title);
    if (matches) return answer;
    if (isOnlyNoted) this.restarts++;
    if (this.findingIds.length >= MAX_FINDINGS || this.restarts > MAX_RESTARTS) {
      this.finished = true;
      return answer + ' This run has enough results. Finish now.';
    }
    await this.openApp();
    return `${answer} The app was started again with cleared data. Test something else, or finish.\n${describeScreen(this.screen!)}`;
  }

  /** Tells the tester what went wrong. The app is only started again when nobody can say what state it is in. */
  private async recover(error: unknown): Promise<string> {
    this.signal.throwIfAborted();
    const reason = describeFailure(error);
    const failedAction = this.attempt?.action;
    const event = this.recordFailure(reason);
    if (this.runner.isSettled) return `Nothing was done. ${reason}`;
    if (error instanceof NoVisibleEffect) this.countDeadButton(failedAction, event);
    if (await this.canGoOn(error, failedAction))
      return `${explainFailure(error, reason)}\n${describeScreen(this.screen!)}`;
    // Before an action that was never sent, the app went there by itself.
    const wasSent = failedAction && !(error instanceof ChangedByItself);
    if (wasSent && failedAction.kind !== 'back' && !isAppGone(reason)) {
      const screen = await this.goBack();
      if (screen) {
        this.screen = screen;
        this.ignoredAction = failedAction;
        this.hasRetreated = true;
        return `${explainFailure(error, reason)} Probe went back to the screen before, so leave that control alone. A failed check now starts the app again before it counts.\n${describeScreen(screen)}`;
      }
    }
    // Going back on the first screen leaves the app, as it should. A crash is another matter.
    if (failedAction?.kind !== 'back' || isAppGone(reason))
      this.note(`Probe had to start the app again. ${reason}`, event);
    if (++this.restarts > MAX_RESTARTS) throw error;
    await this.openApp();
    const warning =
      wasSent && targetOf(failedAction) ? ` Leave ${JSON.stringify(cleanText(targetOf(failedAction)!))} alone.` : '';
    return `${explainFailure(error, reason)}${warning} The app was started again with cleared data, so earlier steps are gone.\n${describeScreen(this.screen!)}`;
  }

  /** Once can be chance. What is chosen already has nothing left to do. */
  private countDeadButton(action?: AndroidAction, event?: ProbeEvent) {
    if (action?.kind !== 'tap' && action?.kind !== 'hold') return;
    const looksUsable = controlsNamed(this.screen!, action.target).some(
      ({ clickable, isField, isSelected, isChecked }) => clickable && !isField && !isSelected && !isChecked,
    );
    const key = JSON.stringify(action);
    const known = this.deadButtons.get(key) ?? { action, count: 0, event, isButton: false };
    // Some frameworks describe a control in another way for a moment, and every press counts.
    this.deadButtons.set(key, { ...known, count: known.count + 1, isButton: known.isButton || looksUsable });
  }

  private noteDeadButtons() {
    for (const { action, count, event, isButton } of this.deadButtons.values()) {
      const step = describeStep(action);
      if (!isButton || count < 2 || this.notes.some(({ text }) => text.startsWith(`${step} changed nothing`))) continue;
      this.note(`${step} changed nothing on the screen, ${count} times. See whether it should have.`, event);
    }
  }

  private async goBack() {
    try {
      return await this.runner.retreat(this.screen!);
    } catch {
      this.signal.throwIfAborted();
      return null;
    }
  }

  /** True once the screen is known again, and so is how it came about. */
  private async canGoOn(error: unknown, failedAction?: AndroidAction) {
    const isKnownKind =
      describeFailure(error).includes(NOT_SENT) ||
      [NoVisibleEffect, ChangedByItself, StillChanging].some((kind) => error instanceof kind);
    const screen = isKnownKind && (await this.readSettledScreen());
    if (!screen) return false;
    // A late effect belongs to an action that is not in the journey, so only an unchanged screen can go on.
    if (error instanceof NoVisibleEffect && !isSameScreen(this.screen!, screen)) return false;
    if (error instanceof StillChanging && failedAction) this.actions.push(failedAction);
    if (error instanceof NoVisibleEffect) {
      // Only a swipe can be replayed without an effect: that is what it does at the end of a list.
      if (failedAction && isScroll(failedAction)) this.actions.push(failedAction);
      else {
        this.ignoredAction = failedAction;
        this.hasRetreated = false;
      }
    }
    this.screen = screen;
    return true;
  }

  /** The last thing a tester did can also have ended the app. */
  private async noteLostApp() {
    if (!this.runner.isSettled) return;
    try {
      await this.runner.confirmScreen();
    } catch (error) {
      this.signal.throwIfAborted();
      if (!(await this.readSettledScreen())) this.note(`The app was gone at the end. ${describeFailure(error)}`);
    }
  }

  private note(text: string, event?: ProbeEvent) {
    const step = event ? { testerId: this.tester.id, k: event.k, t: event.t } : null;
    const cleaned = cleanText(text);
    if (this.notes.some((other) => other.text === cleaned)) return;
    this.notes.push({ kind: 'blocked', text: cleaned, at: step });
  }

  private recordFailure(reason: string) {
    if (!this.attempt) return;
    const { action, startedAt } = this.attempt;
    this.attempt = undefined;
    // The picture would be the one of the step before.
    return this.recording.save(
      { ...describeAction(action), detail: reason, hasFailed: true, startedAt },
      { nodes: [] },
    );
  }

  private async readSettledScreen() {
    try {
      return await this.runner.acceptCurrentScreen();
    } catch {
      this.signal.throwIfAborted();
      return null;
    }
  }

  private async checkpoint() {
    this.signal.throwIfAborted();
    while (this.paused) {
      await this.paused.promise;
      this.signal.throwIfAborted();
    }
  }

  async pause() {
    if (this.paused || this.signal.aborted) return;
    this.paused = Promise.withResolvers<void>();
    this.activityBeforePause = this.tester.now;
    setTesterStatus(this.tester, 'paused', 'Paused');
    this.services.store.saveSession(this.session);
  }

  async resume() {
    if (!this.paused || this.signal.aborted) return;
    this.paused.resolve();
    this.paused = undefined;
    setTesterStatus(this.tester, 'running', this.activityBeforePause || 'Testing Android');
    this.services.store.saveSession(this.session);
  }

  async steer(text: string) {
    if (!this.harness || this.finished || this.signal.aborted)
      throw Error('Only an exploring Android tester can take instructions.');
    const clean = cleanText(text);
    await this.harness.steer(clean);
    this.signal.throwIfAborted();
    const note: SteerNote = {
      id: crypto.randomUUID(),
      testerId: this.tester.id,
      k: this.recording.nextStep(),
      t: elapsedMs(this.tester),
      text: clean,
      status: 'applied',
    };
    this.services.store.saveSteerNote(this.session.id, note);
    return note;
  }

  /** Bugs that were found are still replayed. Written steps have none until their last one, so they just stop. */
  private endAtLimit(reason: 'time-limit' | 'token-limit', isJourney = false) {
    if (isJourney) return this.cancel(reason);
    if (this.finished) return;
    this.reason = reason;
    this.finished = true;
    this.turn.resolve();
  }

  private cancel(reason: SessionSummary['endReason']) {
    if (this.signal.aborted) return;
    this.reason = reason;
    this.controller.abort();
  }

  stop(reason: 'user-stopped') {
    this.cancel(reason);
    return this.done;
  }
}

function toPresenceCheck(args: Record<string, unknown>) {
  const { text, title } = checkVisibleTool.parse(args);
  return { target: text, expected: text, title };
}

const isNamedApartFromText = (node: AndroidNode, target: string) =>
  namesOf({ ...node, text: '', description: node.description === node.text ? '' : node.description }).includes(
    withoutNumber(target),
  );

const targetOf = (action: AndroidAction) => ('target' in action ? action.target : undefined);

/** Messages can quote the screen or a tool, so they are cleaned like any text from the app. */
function describeFailure(error: unknown) {
  const message = error instanceof ZodError ? error.issues[0]?.message : error instanceof Error ? error.message : '';
  const text = cleanText(message || 'That did not work.')
    .split('\n')[0]!
    .slice(0, 250);
  return /[.!?]$/.test(text) ? text : text + '.';
}

/** For the tester. The app's own words are marked as such, unlike in the recording, which only people read. */
function explainFailure(error: unknown, reason: string) {
  if (!(error instanceof NoVisibleEffect) || !error.passing.length) return reason;
  const passing = JSON.stringify(error.passing.map((text) => cleanText(text)));
  return `The action had no lasting visible effect. For a moment the screen showed:\n${wrapUntrusted(passing)}`;
}

/** `id/sign_out` and `id/signOutButton` name what an icon does. */

function describeMismatch(check: AndroidJourney['check'], actual: string) {
  return asksForPresence(check)
    ? `“${check.expected}” was not on the screen`
    : `${check.target} showed “${actual}” instead of “${check.expected}”`;
}
