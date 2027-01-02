import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Box,
  ExplorationMap,
  Finding,
  ProbeEvent,
  ReplayAction,
  SessionSummary,
  StartedAction,
  Tester,
} from '@probe/contract';
import type { BrowserTab } from '../browser/browser-tab.ts';
import { readPageText } from '../browser/bug-checks.ts';
import { DropdownLeftOpenError } from '../browser/choose-option.ts';
import { findCoveringElement, locateByRef, measureBox } from '../browser/elements.ts';
import type { ActivityLogs } from '../browser/page-activity.ts';
import type { IsolatedProbeHost } from '../browser/read-only-tab.ts';
import type { KeyPresses } from '../browser/repeated-key.ts';
import type { UnusedControls } from '../exploration/unused-controls.ts';
import { recordVisit } from '../exploration/exploration-map.ts';
import { isElectronAddress } from '../shared/electron-address.ts';
import { isAppPage, pagePath, routeKey } from '../shared/page-identity.ts';
import { isSecretCardNumber } from '../safety/card-numbers.ts';
import { learnTypedSecret } from '../safety/typed-secrets.ts';
import { wrapUntrusted } from '../safety/untrusted-content.ts';
import { maskTypedSecrets } from '../safety/user-text-secrets.ts';
import type { Store } from '../storage/store.ts';
import type { AcceptedReport, BugReporter } from './bug-reporter.ts';
import type { ExplorationGuide } from './exploration-guide.ts';
import { PageHealthInspector } from './page-health.ts';
import { type PageSummary, readMaskedSnapshot, readPageSummary } from './page-reader.ts';
import { RepeatedActionGuard } from './repeated-action-guard.ts';
import type { ScreenRecorder } from './screen-recorder.ts';
import type { StepHistory } from './step-history.ts';
import { SymptomTracker } from './symptom-tracker.ts';
import { elapsedMs } from './tester-clock.ts';
import { compactSnapshot } from './tools/compact-snapshot.ts';
import { type PreparedToolCall, prepareToolCall } from './tools/prepare-tool-call.ts';
import { type BugReport, type FinishReport, verbForTool } from './tools/tool-definitions.ts';

const MASKED = '[masked]';
const MAX_JOURNEYS = 3;
const MIN_STEPS_BETWEEN_REMARKS = 4;
/** A tester that did less than this had a small task. */
const MIN_STEPS_BEFORE_IDEAS = 10;
/** Share of the time limit after which nobody is asked to go on. */
const LATEST_TIME_FOR_IDEAS = 0.6;
const MINUTE_MS = 60_000;

export interface StepExecutorOptions {
  session: SessionSummary;
  tester: Tester;
  /** Unmasked session + per-tester instructions used for destructive-control checks. */
  instructions: string;
  store: Store;
  map: ExplorationMap;
  unusedControls: UnusedControls;
  tab: BrowserTab;
  history: StepHistory;
  guide: ExplorationGuide;
  recorder: ScreenRecorder;
  reporter: BugReporter;
  isolatedProbe?: IsolatedProbeHost;
  /** What may be stored of user- or tester-written text. */
  maskUserText: (text: string) => string;
  maskTypedSecrets: (text: string) => string;
  isStopped: () => boolean;
  /** The step has found its target and acts on the page now. */
  onActionStarted: (action: StartedAction) => void;
  /** A new finding was saved. Its replay can start. */
  onFinding: (report: AcceptedReport) => void;
  /** Called after each step with a short description of it. */
  onStepDone: (activity: string) => void;
}

/** A tool call in progress. */
interface Step {
  number: number;
  toolName: string;
  args: Record<string, unknown>;
  /** Something was to be typed, but the field is not there to tell whether it is a password. */
  isValueHidden: boolean;
  /** The first-person remark that came with the call, or ''. */
  remark: string;
  startedAt: number;
  /** How much of the logs existed before the step: what follows was caused by it. */
  networkCountBefore: number;
  consoleCountBefore: number;
}

interface StepOutcome {
  ok: boolean;
  target: string;
  detail: string;
  box: Box | null;
  /** What the page did during the call, beyond the change in its snapshot. Page text: untrusted. */
  observed: string;
  /** Probe's own advice to the tester, outside the untrusted block. */
  advice: string;
  report?: AcceptedReport;
}

/** Runs one tool call after another: act, observe the page, record the step and answer the tester. */
export class StepExecutor {
  private readonly options: StepExecutorOptions;
  private readonly repeatedActions = new RepeatedActionGuard();
  private readonly symptoms = new SymptomTracker();
  private readonly pageHealth: PageHealthInspector;
  /** Verdicts on earlier reports that the tester has not heard yet. */
  private readonly verdicts: string[] = [];
  /** The page as the tester last saw it. Refs in its next call point into this. */
  private lastActionEndedAt = 0;
  private snapshot = '';
  private hasGotIdeas = false;

  constructor(options: StepExecutorOptions) {
    this.options = options;
    this.pageHealth = new PageHealthInspector({
      tab: options.tab,
      targetUrl: options.session.targetUrl,
      isAndroid: Boolean(options.session.android),
      strategy: options.tester.strategy,
      viewport: { w: options.tester.w, h: options.tester.h },
      isolatedProbe: options.isolatedProbe,
      isStopped: options.isStopped,
    });
  }

  announceVerdict({ label, verification, runsText }: Finding) {
    this.verdicts.push(`${label} ${verification} ${runsText}`);
  }

  /** Performs a tool call and returns the text the tester gets back. */
  async execute(toolName: string, { saw: remark, ...args }: Record<string, unknown>) {
    const isValueHidden = toolName === 'type' && !(await this.learnSecret(args));
    const saidRemark = typeof remark === 'string' ? remark.trim() : '';
    const spokenRemark = isValueHidden ? maskTypedSecrets(saidRemark, [String(args.value)]) : saidRemark;
    if (spokenRemark) this.recordRemark(spokenRemark);

    const step = this.beginStep(toolName, args, spokenRemark, isValueHidden);
    const pathBefore = this.currentPath();
    const outcome = await this.performTool(step);
    this.throwIfStopped();

    const { tab, recorder, session, store, map } = this.options;
    const previousSnapshot = this.snapshot;
    this.snapshot = await readMaskedSnapshot(tab);
    const screenshot = await recorder.captureStep(step.number);
    const pageSummary = await readPageSummary(tab.page);
    this.throwIfStopped();

    this.labelOrRejectReport(outcome);
    const mapNodeId = this.recordPageVisit(pageSummary, outcome.report?.finding);
    await this.adviseAfterStep(step, outcome, pathBefore);
    this.throwIfStopped();
    const result = this.composeResult(step, outcome, previousSnapshot);
    const event = this.createEvent(step, outcome, { result, screenshot, mapNodeId });

    this.options.history.events.push(event);
    store.saveEvent(session.id, event);
    store.saveMap(session.id, map);
    if (outcome.report) this.saveReport(outcome.report, event);
    this.options.onStepDone(event.verb + ' ' + event.target);
    return result;
  }

  // ---------- performing the call ----------

  private beginStep(toolName: string, args: Record<string, unknown>, remark: string, isValueHidden: boolean): Step {
    const { history, tab } = this.options;
    return {
      number: history.nextStepNumber,
      toolName,
      args,
      isValueHidden,
      remark,
      startedAt: Date.now(),
      networkCountBefore: tab.logs.network.length,
      consoleCountBefore: tab.logs.console.length,
    };
  }

  /** Never throws: a failed call is a step too, and its outcome keeps what was known before the failure. */
  private async performTool(step: Step): Promise<StepOutcome> {
    const outcome: StepOutcome = { ok: true, target: step.toolName, detail: '', box: null, observed: '', advice: '' };
    try {
      await this.runTool(step, outcome);
    } catch (error) {
      outcome.ok = false;
      outcome.detail = await this.describeFailure(step, error);
      if (error instanceof DropdownLeftOpenError) this.options.history.addAction(step.number, error.openingClick);
    }
    return outcome;
  }

  private async runTool(step: Step, outcome: StepOutcome) {
    const { tab, session, guide } = this.options;
    const { toolName, args } = step;

    const call = await prepareToolCall(tab, toolName, args, {
      snapshot: this.snapshot,
      instructions: this.options.instructions,
      targetUrl: session.targetUrl,
    });
    outcome.target = call.label;
    outcome.detail = call.detail;
    outcome.box = call.box;
    outcome.advice += this.repeatedActions.check(toolName, call.action ?? args, tab.page.url(), this.snapshot);
    if (call.action) await this.performBrowserAction(step, outcome, call, call.action);

    const opensPageInTeam = toolName === 'open' && session.testers.length > 1;
    if (toolName === 'coverage' || opensPageInTeam) outcome.advice += guide.describeSessionKnowledge();
    if (toolName === 'report_bug') await this.acceptReport(step, outcome);
    if (toolName === 'finish') {
      this.assertSymptomsReported();
      this.suggestIdeasOnce(outcome);
      this.recordJourneys(args);
    }
  }

  private async performBrowserAction(step: Step, outcome: StepOutcome, call: PreparedToolCall, action: ReplayAction) {
    const { tab, history } = this.options;
    await tab.assertAllowed(action, call.element);
    this.announceAction(step, call, action);
    const pathBefore = this.currentPath();
    const keyPresses = await tab.act(action, call.element);
    if (keyPresses) this.noteKeyPresses(outcome, keyPresses);
    if (outcome.box && call.element) {
      // The screenshot shows the state after the step: drop the highlight when it moved to another page.
      const isSamePage = this.currentPath() === pathBefore;
      outcome.box = (await measureBox(call.element)) ?? (isSamePage ? outcome.box : null);
    }
    const recorded = keyPresses?.recorded ?? action;
    if ('target' in recorded && recorded.target && this.lastActionEndedAt && !tab.isSlowToReact) {
      recorded.readyWithinMs = Math.max(0, step.startedAt - this.lastActionEndedAt);
      recorded.fromRoute = routeKey(pathBefore);
    }
    this.lastActionEndedAt = Date.now();
    history.addAction(step.number, recorded);
    history.noteTextAfter(action, await readPageText(tab.page).catch(() => ''));
  }

  /**
   * Finds out whether the call is about to type a secret. The remark can repeat it, and clients get that first.
   * Returns false when nobody can tell, as with a stale ref.
   */
  private async learnSecret({ ref, value }: Record<string, unknown>) {
    const { page, mask } = this.options.tab;
    if (typeof value !== 'string') return true;
    if (isSecretCardNumber(value)) mask.addSecret(value);
    if (typeof ref !== 'string') return false;
    const field = locateByRef(page, ref);
    if (!(await field.count().catch(() => 0))) return false;
    await learnTypedSecret(mask, field, value).catch(() => mask.addSecret(value));
    return true;
  }

  /** Costs the tester no time: nobody waits for the clients. */
  private announceAction({ number, toolName, remark }: Step, { label, box }: PreparedToolCall, action: ReplayAction) {
    const { tester, onActionStarted } = this.options;
    const isKeyOnly = action.do === 'press' && !action.target;
    onActionStarted({
      testerId: tester.id,
      k: number,
      verb: verbForTool(toolName),
      target: this.maskDeep(isKeyOnly ? action.key : label),
      box: box && isCentreInView(box, tester) ? box : null,
      remark: this.maskNote(remark),
    });
  }

  private async acceptReport(step: Step, outcome: StepOutcome) {
    outcome.report = await this.options.reporter.accept(step.args as BugReport, step.number, this.currentPath());
    outcome.target = outcome.report.finding.title;
    outcome.detail = 'Verifying';
  }

  /** The step failed when it did not get where it was sent, although the keys were pressed. */
  private noteKeyPresses(outcome: StepOutcome, { focusPath, missedControl }: KeyPresses) {
    outcome.detail += ` × ${focusPath.length}`;
    outcome.observed = 'Focus went to: ' + focusPath.join(' > ');
    if (missedControl === null) return;
    outcome.ok = false;
    outcome.advice += 'The control in until was not reached. Focus is on the last one listed. Use its full name.\n';
  }

  private assertSymptomsReported() {
    const { store, session, tab } = this.options;
    const unreported = this.symptoms.takeUnreported(store.list('findings', session.id));
    if (unreported.length)
      throw Error(
        `Not finished: nobody reported ${tab.mask.maskText(unreported.join('; '))}. Reproduce and report it, or call finish again if it is expected behaviour.`,
      );
  }

  /** Small models finish early. The first time, they hear what nobody has tried yet. The second time they may go. */
  private suggestIdeasOnce(outcome: StepOutcome) {
    const { history, session, tester, unusedControls } = this.options;
    const hasTime = elapsedMs(tester) < session.maxMinutes * MINUTE_MS * LATEST_TIME_FOR_IDEAS;
    if (this.hasGotIdeas || !hasTime || history.nextStepNumber < MIN_STEPS_BEFORE_IDEAS) return;
    this.hasGotIdeas = true;
    const ideas = unusedControls.takeIdeas();
    if (!ideas.length) return;
    outcome.advice +=
      'Not finished: there is time left. Nobody tried the ideas below. Unless your task excludes them, test each for limits, values that conflict with related fields, repeated use and state after Back. Then finish.\n';
    throw Error('Not tried: ' + ideas.join('; '));
  }

  private recordJourneys({ journeys = [] }: FinishReport) {
    const { history, map, tab } = this.options;
    for (const { name, from_step, to_step } of journeys.slice(0, MAX_JOURNEYS)) {
      const nodeIds = history.nodesVisitedBetween(from_step, to_step);
      if (nodeIds.length) map.journeys.push({ name: tab.mask.maskText(name).slice(0, 40), nodeIds });
    }
  }

  private async describeFailure({ toolName, args }: Step, error: unknown) {
    const isReport = toolName === 'report_bug';
    const raw = String(error instanceof Error ? error.message : error);
    const message = this.options.tab.mask.maskText(raw).slice(0, isReport ? 1500 : 300);
    const isTimeout = /Timeout \d+ms exceeded/.test(message);
    const description = isTimeout ? await this.explainTimeout(toolName, args.ref) : message;
    return description
      .split('\n')
      .slice(0, isReport ? 12 : 1)
      .join('\n');
  }

  private async explainTimeout(toolName: string, ref: unknown) {
    const covering =
      typeof ref === 'string'
        ? await findCoveringElement(locateByRef(this.options.tab.page, ref)).catch(() => null)
        : null;
    if (covering) return 'blocked by ' + covering.replace(/\.$/, '');
    return toolName === 'wait_for' ? 'did not appear in 2 s' : 'no response in 2 s';
  }

  // ---------- after the call ----------

  /** Another tester may have reported the same defect while the screenshot was captured. */
  private labelOrRejectReport(outcome: StepOutcome) {
    if (!outcome.report) return;
    const { reporter, store, session } = this.options;
    const { finding } = outcome.report;
    const known = reporter.findDuplicate(finding);
    if (known) {
      outcome.report = undefined;
      outcome.ok = false;
      outcome.detail = 'Already known: ' + known.title;
    } else finding.label = 'F' + (store.list('findings', session.id).length + 1);
  }

  private recordPageVisit(pageSummary: PageSummary | null, finding?: Finding) {
    if (!pageSummary || !this.isOnAppPage()) return null;
    const { map, tab, history } = this.options;
    const { mask } = tab;
    return recordVisit(map, {
      path: mask.maskText(this.currentPath()),
      title: mask.maskText(pageSummary.title).slice(0, 80),
      links: mask.maskDeep(pageSummary.links),
      previousNodeId: history.lastEvent?.mapNodeId,
      state: finding?.title || mask.maskDeep(pageSummary).dialog,
      finding,
    });
  }

  private async adviseAfterStep(step: Step, outcome: StepOutcome, pathBefore: string) {
    const { tab, guide, tester } = this.options;
    const currentPath = this.currentPath();
    const health = this.isOnAppPage() ? await this.pageHealth.inspect(currentPath, step.toolName) : undefined;
    const notice = this.symptoms.observeDetailed({
      stepNumber: step.number,
      toolName: step.toolName,
      succeeded: outcome.ok,
      target: outcome.target,
      detail: outcome.detail,
      path: currentPath,
      snapshot: this.snapshot,
      viewport: { w: tester.w, h: tester.h },
      activity: this.activityDuring(step),
      health,
    });
    outcome.advice += notice.advice;
    if (notice.evidence) outcome.observed = [outcome.observed, notice.evidence].filter(Boolean).join('\n');
    if (outcome.report) this.symptoms.markReported(outcome.report.finding);
    this.trackControls(step, outcome, pathBefore);

    if (!this.isOnAppPage()) return;
    guide.currentRoute = tab.mask.maskText(routeKey(currentPath));
    if (step.toolName !== 'report_bug' && step.toolName !== 'finish') outcome.advice += guide.countStepOnPage();
  }

  private trackControls(step: Step, outcome: StepOutcome, pathBefore: string) {
    const { tab, unusedControls } = this.options;
    const { ref } = step.args;
    if (outcome.ok && typeof ref === 'string' && step.toolName !== 'check_layout')
      unusedControls.markUsed({
        path: tab.mask.maskText(pathBefore),
        name: tab.mask.maskText(outcome.target),
        toolName: step.toolName,
        sentData: this.activityDuring(step).network.some((request) => request.method !== 'GET'),
      });
    if (this.isOnAppPage()) unusedControls.see(tab.mask.maskText(this.currentPath()), this.snapshot);
  }

  /** Probe's words come first. Everything the page can influence goes into the untrusted block. */
  private composeResult(step: Step, outcome: StepOutcome, previousSnapshot: string) {
    const { tab, history, guide, tester } = this.options;
    const { network, console } = this.activityDuring(step);
    const requests = network
      .filter((request) => !isAsset(request.path) || (request.status ?? 0) >= 400)
      .slice(-8)
      .map((request) => `${request.method} ${request.path} ${request.status}`);
    const messages = console.slice(-3).map((entry) => entry.message);
    const isLost = !outcome.ok && outcome.detail.startsWith('Stale ref');
    const showsWholePage = step.toolName === 'read_page' || step.toolName === 'open' || isLost;
    const isDesktopApp = isElectronAddress(this.options.session.targetUrl);
    const page = compactSnapshot(this.snapshot, showsWholePage ? '' : previousSnapshot, isDesktopApp);

    const status = outcome.ok ? 'OK' : 'ERROR';
    const entryStep = history.findLastEntryStep() ?? 'none';
    const verdicts = this.verdicts.splice(0).join('\n');
    const news = guide.takeNewsFromPeers(tester.id);
    const pageContent = [this.currentPath(), outcome.detail, outcome.observed, ...requests, ...messages, page, news]
      .filter(Boolean)
      .join('\n');
    return tab.mask.maskText(
      `Step ${step.number} ${step.toolName} ${status} (open step ${entryStep})\n${outcome.advice}${verdicts}\n` +
        wrapUntrusted(pageContent),
    );
  }

  private createEvent(
    step: Step,
    { ok, target, detail, box, report }: StepOutcome,
    recorded: { result: string; screenshot: string | null; mapNodeId: string | null },
  ): ProbeEvent {
    const { tester, tab } = this.options;
    const { page, mask } = tab;
    const verb = verbForTool(step.toolName);
    const isNote = step.toolName === 'note';
    const args = step.isValueHidden && mask.enabled ? { ...step.args, value: MASKED } : step.args;
    const input = isNote ? this.maskNoteInput(args) : this.maskDeep(args);
    return {
      id: crypto.randomUUID(),
      testerId: tester.id,
      k: step.number,
      t: elapsedMs(tester),
      kind: verb === 'observe' || verb === 'check' ? 'obs' : 'act',
      verb,
      ok,
      ...this.maskDeep({ detail, url: page.url(), path: this.currentPath() }),
      target: isNote ? this.maskNote(target) : this.maskDeep(target),
      box,
      pointer: box ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : null,
      screenshot: recorded.screenshot,
      tool: {
        name: step.toolName,
        input,
        result: recorded.result,
        durationMs: Date.now() - step.startedAt,
      },
      findingId: report?.finding.id ?? null,
      mapNodeId: recorded.mapNodeId,
    };
  }

  private saveReport(report: AcceptedReport, event: ProbeEvent) {
    const { store, session, onFinding } = this.options;
    const { finding, screenshotBytes } = report;
    const customFile = finding.repro.readOnly ? saveCustomViewportScreenshot(store, session.id, screenshotBytes) : null;
    finding.screenshot = finding.repro.readOnly ? customFile : event.screenshot;
    finding.eventId = event.id;
    finding.mapNodeId = event.mapNodeId;
    try {
      store.saveNewFinding(finding);
    } catch (error) {
      if (customFile) removeFileQuietly(join(store.sessionFolder(session.id), customFile));
      throw error;
    }
    session.bugCount++;
    onFinding(report);
  }

  /** A first-person remark that came with an action becomes its own timeline note, at no extra model turn. */
  private recordRemark(remark: string) {
    const { history, tester, store, session } = this.options;
    const { lastEvent } = history;
    if (!lastEvent || this.isTooSoonForRemark(lastEvent)) return;
    const event: ProbeEvent = {
      ...lastEvent,
      id: crypto.randomUUID(),
      k: history.nextStepNumber,
      t: elapsedMs(tester),
      kind: 'obs',
      verb: 'observe',
      target: this.maskNote(remark),
      detail: '',
      ok: true,
      tool: { name: 'note', input: {}, result: null, durationMs: 0 },
      findingId: null,
    };
    history.events.push(event);
    store.saveEvent(session.id, event);
  }

  private maskNoteInput(args: Record<string, unknown>) {
    return typeof args.text === 'string' ? { ...args, text: this.maskNote(args.text) } : args;
  }

  /** The tab's mask knows what this tester typed, the session's also what the others did. */
  private maskDeep<Value>(value: Value): Value {
    const { tab, maskTypedSecrets: maskTyped } = this.options;
    // The user chose to keep passwords in recordings.
    if (!tab.mask.enabled) return tab.mask.maskDeep(value);
    const mask = (_: string, item: unknown) => (typeof item === 'string' ? maskTyped(item) : item);
    return JSON.parse(JSON.stringify(tab.mask.maskDeep(value), mask)) as Value;
  }

  /** The tab's mask also finds its own secrets inside URLs. The session's knows what other testers typed. */
  private maskNote(text: string) {
    const { tab, maskUserText } = this.options;
    return maskUserText(tab.mask.maskSecretValues(text));
  }

  /** Keeps the timeline readable: a remark per new page, otherwise at most every fourth step. */
  private isTooSoonForRemark(lastEvent: ProbeEvent) {
    const lastNote = this.options.history.events.findLast(
      (event) => event.kind === 'obs' && event.tool.name === 'note',
    );
    if (!lastNote || lastNote.mapNodeId !== lastEvent.mapNodeId) return false;
    return lastEvent.k - lastNote.k < MIN_STEPS_BETWEEN_REMARKS;
  }

  // ---------- helpers ----------

  private activityDuring({ networkCountBefore, consoleCountBefore }: Step): ActivityLogs {
    const { network, console } = this.options.tab.logs;
    return { network: network.slice(networkCountBefore), console: console.slice(consoleCountBefore) };
  }

  private currentPath() {
    return pagePath(this.options.tab.page.url());
  }

  private isOnAppPage() {
    return isAppPage(this.options.tab.page.url());
  }

  private throwIfStopped() {
    if (this.options.isStopped()) throw Error('Stopped');
  }
}

/** Pictures, styles and code of a page say something only when they fail to load. */
function isAsset(requestPath: string) {
  return /\.(css|js|png|jpe?g|gif|svg|webp|avif|ico|woff2?)$/.test(requestPath);
}

function isCentreInView({ x, y, w, h }: Box, viewport: { w: number; h: number }) {
  const centreX = x + w / 2;
  const centreY = y + h / 2;
  return centreX >= 0 && centreY >= 0 && centreX <= viewport.w && centreY <= viewport.h;
}

function saveCustomViewportScreenshot(store: Store, sessionId: string, jpeg?: Buffer): string | null {
  if (!jpeg) return null;
  const fileName = crypto.randomUUID() + '.jpg';
  try {
    writeFileSync(join(store.sessionFolder(sessionId), fileName), jpeg, { flag: 'wx', mode: 0o600 });
    return fileName;
  } catch {
    return null;
  }
}

function removeFileQuietly(filePath: string) {
  try {
    unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors when storage failed before or during write.
  }
}
