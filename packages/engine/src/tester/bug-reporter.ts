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
import { pinAmbiguousChecks } from '../browser/pin-checks.ts';
import { isDuplicate, isSimilar } from '../findings/duplicates.ts';
import { describeEvidence } from '../findings/evidence.ts';
import type { LongerRepro } from '../findings/replay-verification.ts';
import { explainWeakChecks } from '../findings/weak-checks.ts';
import type { Store } from '../storage/store.ts';
import type { StepHistory } from './step-history.ts';
import { elapsedMs } from './tester-clock.ts';
import type { BugReport } from './tools/tool-definitions.ts';

const MAX_LONGER_REPRO_ACTIONS = 40;
const LOG_CHECKS: BugCheck['type'][] = ['requestCount', 'requestStatus', 'consoleError'];

export interface BugReporterOptions {
  session: SessionSummary;
  tester: Tester;
  store: Store;
  tab: BrowserTab;
  history: StepHistory;
  plannedReplays: number;
}

/** A report that Probe accepted, not saved yet. */
export interface AcceptedReport {
  finding: Finding;
  /** The reproduction with values as typed: the copy in the finding is masked. */
  actions: ReplayAction[];
  longerRepro?: LongerRepro;
}

interface RecordedLogs {
  network: NetworkEntry[];
  errors: ConsoleEntry[];
}

/** Decides whether a bug report is acceptable. Every refusal tells the tester what to change. */
export class BugReporter {
  private readonly options: BugReporterOptions;

  constructor(options: BugReporterOptions) {
    this.options = options;
  }

  async accept(report: BugReport, stepNumber: number, path: string): Promise<AcceptedReport> {
    const { history, tab } = this.options;
    // A step inside a sequence stands for the open step that began it.
    const firstStep = history.findLastEntryStep(report.from_step);
    if (firstStep === undefined || report.from_step >= history.nextStepNumber)
      throw Error('from_step must be a successful open step');
    assertDescribesDefect(report);

    const logs = this.readLogsSince(firstStep);
    const activity = { network: logs.network, console: logs.errors };
    const checks = await pinAmbiguousChecks(tab.page, report.checks, activity);
    const falseChecks = await explainFalseChecks(tab.page, checks, activity, history.textAfterLastAction);
    if (falseChecks) throw Error(falseChecks);

    this.assertNotDismissedBefore(report, path);
    if (!report.distinct) this.assertNotSimilarToKnown(report, path);

    const actions = history.actionsSince(firstStep);
    const weakness = explainWeakChecks(checks, actions);
    if (weakness) throw Error(weakness);
    const finding = this.createFinding({ ...report, checks }, stepNumber, path, actions, logs);
    return { finding, actions, longerRepro: this.findLongerRepro(checks, actions) };
  }

  /** The reproduction from the very first page, for a tester that left out what the bug needs, such as a filled cart. */
  private findLongerRepro(checks: BugCheck[], actions: ReplayAction[]): LongerRepro | undefined {
    const { history, tab } = this.options;
    const allActions = history.allActions();
    const isLonger = allActions.length > actions.length && allActions.length <= MAX_LONGER_REPRO_ACTIONS;
    // Logs look back over the whole replay, so what happened before the reported steps could satisfy these checks.
    if (!isLonger || checks.some((check) => LOG_CHECKS.includes(check.type))) return undefined;
    return { actions: allActions, maskedActions: tab.mask.maskDeep(allActions) };
  }

  /** The finding of this session that already describes the same defect. Testers work at the same time. */
  findDuplicate({ title, path, repro }: Finding) {
    const { store, session } = this.options;
    return store.list('findings', session.id).find((known) => isDuplicate(known, { title, path }, repro.checks));
  }

  private readLogsSince(firstStep: number): RecordedLogs {
    const { store, session, tester } = this.options;
    const isRelevant = (entry: { testerId: string; k: number }) => entry.testerId === tester.id && entry.k >= firstStep;
    return {
      network: store.list('network', session.id).filter(isRelevant),
      errors: store.list('console', session.id).filter((entry) => isRelevant(entry) && entry.level === 'error'),
    };
  }

  private assertNotDismissedBefore({ title, checks }: BugReport, path: string) {
    const { store, session } = this.options;
    const isDismissedInProject = (finding: Finding) =>
      finding.triage === 'dismissed' && store.get('sessions', finding.sessionId).projectId === session.projectId;
    const known = store
      .list('findings')
      .filter(isDismissedInProject)
      .find((finding) => isDuplicate(finding, { title, path }, checks));
    if (known) throw Error('Already known: ' + known.title);
  }

  private assertNotSimilarToKnown({ title }: BugReport, path: string) {
    const { store, session } = this.options;
    const similar = store.list('findings', session.id).find((finding) => isSimilar(finding, { title, path }));
    if (similar)
      throw Error(
        `Similar to ${similar.label} "${similar.title}". If that is the same defect, move on. If yours is different, report again with distinct: true.`,
      );
  }

  private createFinding(
    report: BugReport,
    stepNumber: number,
    path: string,
    actions: ReplayAction[],
    logs: RecordedLogs,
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
      repro: { actions, checks: report.checks },
    });
    return {
      id: crypto.randomUUID(),
      label: '',
      sessionId: session.id,
      testerId: tester.id,
      testerName: tester.name,
      eventId: null,
      k: stepNumber,
      t: elapsedMs(tester),
      severity: report.severity,
      verification: 'Verifying',
      runsText: `0 of ${plannedReplays} replays`,
      replays: { completed: 0, planned: plannedReplays, reproduced: 0 },
      triage: 'open',
      sentHistory: [],
      viewport: { w: tester.w, h: tester.h },
      screenshot: null,
      box: history.lastEvent?.box ?? null,
      verificationNote: null,
      mapNodeId: null,
      createdAt: Date.now(),
      ...maskedText,
    };
  }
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
