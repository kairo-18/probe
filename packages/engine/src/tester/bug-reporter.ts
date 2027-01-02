import type {
  BugCheck,
  ConsoleEntry,
  Finding,
  NetworkEntry,
  ReplayAction,
  SessionSummary,
  Tester,
} from '@probe/contract';
import type { BrowserTab } from '../browser/browser-tab.ts';
import { explainFalseChecks } from '../browser/bug-checks.ts';
import { findFadedCheck } from '../browser/faded-elements.ts';
import { takeMaskedScreenshot } from '../browser/masked-screenshot.ts';
import { pinAmbiguousChecks } from '../browser/pin-checks.ts';
import {
  assertReadOnlyReplayActions,
  type IsolatedProbeHost,
  isWebHttpTarget,
  withReadOnlyProbeTab,
} from '../browser/read-only-tab.ts';
import { isElectronAddress } from '../shared/electron-address.ts';
import { isDuplicate, isSimilar } from '../findings/duplicates.ts';
import { describeEvidence } from '../findings/evidence.ts';
import type { LongerRepro } from '../findings/replay-verification.ts';
import { explainWeakChecks, onlyNamesPage } from '../findings/weak-checks.ts';
import type { Store } from '../storage/store.ts';
import type { StepHistory } from './step-history.ts';
import { elapsedMs } from './tester-clock.ts';
import type { BugReport } from './tools/tool-definitions.ts';

const MAX_LONGER_REPRO_ACTIONS = 40;
const MAX_DESKTOP_ACTIONS = 20;
const CUSTOM_VIEWPORT_TIMEOUT_MS = 6000;
const CUSTOM_VIEWPORT_CHECK_TYPES = new Set<BugCheck['type']>(['horizontalOverflow', 'elementCovered', 'brokenImage']);

export interface BugReporterOptions {
  session: SessionSummary;
  tester: Tester;
  store: Store;
  tab: BrowserTab;
  history: StepHistory;
  plannedReplays: number;
  accountId?: string;
  isolatedProbe?: IsolatedProbeHost;
}

/** A report that Probe accepted, not saved yet. */
export interface AcceptedReport {
  finding: Finding;
  /** The reproduction with values as typed: the copy in the finding is masked. */
  actions: ReplayAction[];
  longerRepro?: LongerRepro;
  /** Masked JPEG captured at a custom reported viewport; persisted only once the finding is saved. */
  screenshotBytes?: Buffer;
}

interface RecordedLogs {
  network: NetworkEntry[];
  errors: ConsoleEntry[];
}

/** Decides whether a bug report is acceptable. Every refusal tells the tester what to change. */
export class BugReporter {
  private readonly options: BugReporterOptions;
  /** Pages for which the tester was asked whether reaching them is the defect. */
  private readonly questionedPages = new Set<string>();

  /** Open steps after which the tester was asked for a shorter way to the bug. */
  private readonly questionedSequences = new Set<number>();

  constructor(options: BugReporterOptions) {
    this.options = options;
  }

  async accept(report: BugReport, stepNumber: number, path: string): Promise<AcceptedReport> {
    const { history } = this.options;
    // A step inside a sequence stands for the open step that began it.
    const firstStep = history.findLastEntryStep(report.from_step);
    if (firstStep === undefined || report.from_step >= history.nextStepNumber)
      throw Error('from_step must be a successful open step');
    assertDescribesDefect(report);

    const logs = this.readLogsSince(firstStep);
    const actions = history.actionsSince(firstStep);
    const viewport = this.resolveViewport(report.viewport);
    const { checks, screenshotBytes } = await this.validateChecksAtViewport(report.checks, actions, viewport, logs);

    if (isElectronAddress(this.options.session.targetUrl)) await this.assertFitsDesktopApp(checks, firstStep);
    this.assertNotDismissedBefore(report, path, checks, viewport);
    if (!report.distinct) this.assertNotSimilarToKnown(report, path, checks, viewport);

    const weakness = explainWeakChecks(checks, actions, history.textBeforeLastAction);
    if (weakness) throw Error(weakness);
    if (history.hasLastActionLedTo(path)) await this.questionPageAsEvidence(checks, path);
    const isReadOnlyViewport = viewport.w !== this.options.tester.w || viewport.h !== this.options.tester.h;
    const finding = this.createFinding(
      { ...report, checks },
      stepNumber,
      path,
      actions,
      logs,
      viewport,
      isReadOnlyViewport,
    );
    const { accountId } = this.options;
    // An account from before from_step has to stay the one that exists.
    if (!isReadOnlyViewport && accountId && history.isFirstTypedSince(firstStep, accountId))
      finding.repro.accountId = accountId;
    return {
      finding,
      actions,
      longerRepro: isReadOnlyViewport ? undefined : this.findLongerRepro(actions),
      screenshotBytes,
    };
  }

  private resolveViewport(requested?: { w: number; h: number }) {
    const { tester, session } = this.options;
    if (!requested || !isWebHttpTarget(session.targetUrl, Boolean(session.android)))
      return { w: tester.w, h: tester.h };
    return { w: requested.w, h: requested.h };
  }

  /** Validates checks on the live tab, or in a strictly read-only isolated web tab when reporting at another viewport. */
  private async validateChecksAtViewport(
    rawChecks: BugCheck[],
    actions: ReplayAction[],
    viewport: { w: number; h: number },
    logs: RecordedLogs,
  ): Promise<{ checks: BugCheck[]; screenshotBytes?: Buffer }> {
    const { tester, tab, history, isolatedProbe, session } = this.options;
    const isSameViewport = viewport.w === tester.w && viewport.h === tester.h;
    if (isSameViewport) {
      const activity = { network: logs.network, console: logs.errors };
      const checks = await pinAmbiguousChecks(tab.page, rawChecks, activity);
      const falseChecks = await explainFalseChecks(tab.page, checks, activity, history.textAfterLastAction);
      if (falseChecks) throw Error(falseChecks);
      return { checks };
    }
    if (!isWebHttpTarget(session.targetUrl, Boolean(session.android)) || !isolatedProbe)
      throw Error('Reporting at a custom viewport is only supported for HTTP(S) web targets.');
    assertSafeCustomViewportReport(rawChecks, actions, session.blockedPaths);

    return withReadOnlyProbeTab(
      {
        openTarget: isolatedProbe.openTarget,
        baseTabOptions: isolatedProbe.baseTabOptions(),
        viewport,
        timeoutMs: CUSTOM_VIEWPORT_TIMEOUT_MS,
        signal: isolatedProbe.signal?.(),
      },
      async (probeTab, signal) => {
        for (const secret of tab.mask.secretValues) probeTab.mask.secretValues.add(secret);
        for (const action of actions) {
          if (signal.aborted) throw Error('Custom viewport validation cancelled.');
          await probeTab.act(action);
        }
        const checks = await pinAmbiguousChecks(probeTab.page, rawChecks, probeTab.logs);
        const falseChecks = await explainFalseChecks(probeTab.page, checks, probeTab.logs, '');
        if (falseChecks) throw Error(falseChecks);
        const screenshotBytes = await takeMaskedScreenshot(probeTab).catch(() => undefined);
        return { checks, screenshotBytes };
      },
    );
  }

  /** What a tester of a desktop app cannot know, or forgets: how things look, and that a replay starts from nothing. */
  private async assertFitsDesktopApp(checks: BugCheck[], firstStep: number) {
    const { tab, history } = this.options;
    const faded = await findFadedCheck(tab.page, checks);
    if (faded)
      throw Error(
        `The app shows this strongly faded, which the page text does not tell: ${JSON.stringify(faded)}. That can be how it marks what is filtered out or not available. Do not report it as unchanged.`,
      );
    const actionCount = history.actionsSince(firstStep).length;
    if (actionCount <= MAX_DESKTOP_ACTIONS || this.questionedSequences.has(firstStep)) return;
    this.questionedSequences.add(firstStep);
    throw Error(
      `There are ${actionCount} actions since the last open, too many to replay reliably. Call open now, do only what the bug needs, and report it again there. If the bug does not show that way, find out what else it needs.`,
    );
  }

  /** Asked once per page: only the tester knows whether the page itself is wrong. */
  private async questionPageAsEvidence(checks: BugCheck[], path: string) {
    if (this.questionedPages.has(path)) return;
    const headings = await this.options.tab.page.getByRole('heading').allInnerTexts();
    if (!onlyNamesPage(checks, headings)) return;
    this.questionedPages.add(path);
    throw Error(
      'These checks only show that this page was reached. If the wrong value was on an earlier page, go back and report it there, with a check for that value. If this page itself is the defect, report again unchanged.',
    );
  }

  /** The reproduction from the very first page, for a tester that left out what the bug needs, such as a filled cart. */
  private findLongerRepro(actions: ReplayAction[]): LongerRepro | undefined {
    const { history, tab, session } = this.options;
    // `open` starts a desktop app from scratch, so nothing before it can matter.
    if (isElectronAddress(session.targetUrl)) return undefined;
    const allActions = history.allActions();
    const isLonger = allActions.length > actions.length && allActions.length <= MAX_LONGER_REPRO_ACTIONS;
    if (!isLonger) return undefined;
    const { accountId } = this.options;
    return {
      actions: allActions,
      maskedActions: tab.mask.maskDeep(allActions),
      reportedFrom: allActions.length - actions.length,
      // The sign-up is among these actions, whenever it was.
      accountId: accountId && history.isFirstTypedSince(0, accountId) ? accountId : undefined,
    };
  }

  /** The finding of this session that already describes the same defect. Testers work at the same time. */
  findDuplicate({ title, path, viewport, repro }: Finding) {
    const { store, session } = this.options;
    return store
      .list('findings', session.id)
      .find((known) => this.isSameUser(known) && isDuplicate(known, { title, path, viewport }, repro.checks));
  }

  /** What is right for one user can be a defect for another. */
  private isSameUser({ signInAs }: Finding) {
    return signInAs === this.options.tester.signInAs;
  }

  private readLogsSince(firstStep: number): RecordedLogs {
    const { store, session, tester } = this.options;
    const isRelevant = (entry: { testerId: string; k: number }) => entry.testerId === tester.id && entry.k >= firstStep;
    return {
      network: store.list('network', session.id).filter(isRelevant),
      errors: store.list('console', session.id).filter((entry) => isRelevant(entry) && entry.level === 'error'),
    };
  }

  private assertNotDismissedBefore(
    { title, distinct }: BugReport,
    path: string,
    checks: BugCheck[],
    viewport: { w: number; h: number },
  ) {
    const { store, session } = this.options;
    const isDismissedInProject = (finding: Finding) =>
      finding.triage === 'dismissed' && store.get('sessions', finding.sessionId).projectId === session.projectId;
    const known = store
      .list('findings')
      .filter((finding) => isDismissedInProject(finding) && (this.isSameUser(finding) || !distinct))
      .find((finding) => isDuplicate(finding, { title, path, viewport }, checks));
    if (known) throw Error('Already known: ' + known.title + this.explainOtherUser(known));
  }

  private explainOtherUser(known: Finding) {
    if (this.isSameUser(known)) return '';
    const user = known.signInAs ? `as "${known.signInAs}"` : 'signed out';
    return ` It was found ${user}. If the defect is that your user can see or do this too, report again with distinct: true.`;
  }

  private assertNotSimilarToKnown(
    { title }: BugReport,
    path: string,
    checks: BugCheck[],
    viewport: { w: number; h: number },
  ) {
    const { store, session } = this.options;
    const similar = store
      .list('findings', session.id)
      .find(
        (finding) =>
          isSimilar(finding, { title, path, viewport }, checks) ||
          (!this.isSameUser(finding) && isDuplicate(finding, { title, path, viewport }, checks)),
      );
    if (similar)
      throw Error(
        `Similar to ${similar.label} "${similar.title}". If that is the same defect, move on. If yours is different, report again with distinct: true.${this.explainOtherUser(similar)}`,
      );
  }

  private createFinding(
    report: BugReport,
    stepNumber: number,
    path: string,
    actions: ReplayAction[],
    logs: RecordedLogs,
    viewport: { w: number; h: number },
    isReadOnlyViewport: boolean,
  ): Finding {
    const { session, tester, tab, history, plannedReplays } = this.options;
    const maskedText = tab.mask.maskDeep({
      title: report.title,
      expected: report.expected,
      actual: report.actual,
      note: report.note || report.title,
      steps: report.steps,
      evidence: describeEvidence(report.checks, logs.network, logs.errors),
      path,
      where: findSourcePosition(logs.errors),
      repro: { actions, checks: report.checks, ...(isReadOnlyViewport ? { readOnly: true as const } : {}) },
    });
    return {
      id: crypto.randomUUID(),
      label: '',
      sessionId: session.id,
      testerId: tester.id,
      testerName: tester.name,
      signInAs: tester.signInAs,
      eventId: null,
      k: stepNumber,
      t: elapsedMs(tester),
      severity: report.severity,
      verification: 'Verifying',
      runsText: `0 of ${plannedReplays} replays`,
      replays: { completed: 0, planned: plannedReplays, reproduced: 0 },
      triage: 'open',
      sentHistory: [],
      viewport,
      screenshot: null,
      box: isReadOnlyViewport ? null : (history.lastEvent?.box ?? null),
      verificationNote: null,
      mapNodeId: null,
      createdAt: Date.now(),
      ...maskedText,
    };
  }
}

/** Custom viewports may only verify read-only layout/visual checks without form, click, or destructive actions. */
function assertSafeCustomViewportReport(checks: BugCheck[], actions: ReplayAction[], blockedPaths?: string[]) {
  if (!checks.every((check) => CUSTOM_VIEWPORT_CHECK_TYPES.has(check.type)))
    throw Error(
      'Custom viewport reporting only supports visual/layout checks (horizontalOverflow, elementCovered, brokenImage).',
    );
  assertReadOnlyReplayActions(actions, blockedPaths);
}

/** Small models sometimes report a finished journey as if it were a bug. */
function assertDescribesDefect({ title, expected, actual }: BugReport) {
  const isPlaceholder = /^placeholder( journey)?$/i.test(title.trim());
  if (isPlaceholder || expected === actual)
    throw Error('Report only actual defects, not a journey. Use finish to list journeys.');
}

/** The last error that names a script file and line. */
function findSourcePosition(errors: ConsoleEntry[]) {
  return errors.findLast((error) => /\.[cm]?[jt]sx?:\d+$/.test(error.source))?.source ?? null;
}
