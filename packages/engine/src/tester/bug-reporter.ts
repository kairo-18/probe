import type { ConsoleEntry, Finding, NetworkEntry, ReplayAction, SessionSummary, Tester } from '@probe/contract';
import type { BrowserTab } from '../browser/browser-tab.ts';
import { explainFalseChecks } from '../browser/bug-checks.ts';
import { isDuplicate, isSimilar } from '../findings/duplicates.ts';
import { describeEvidence } from '../findings/evidence.ts';
import { explainWeakChecks } from '../findings/weak-checks.ts';
import { accountIdOf } from '../shared/made-up-account.ts';
import type { Store } from '../storage/store.ts';
import type { StepHistory } from './step-history.ts';
import { elapsedMs } from './tester-clock.ts';
import type { BugReport } from './tools/tool-definitions.ts';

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
    if (!history.isEntryStep(report.from_step)) throw Error('from_step must be a successful open step');
    assertDescribesDefect(report);

    const firstStep = history.events[report.from_step]!.k;
    const logs = this.readLogsSince(firstStep);
    const falseChecks = await explainFalseChecks(tab.page, report.checks, {
      network: logs.network,
      console: logs.errors,
    });
    if (falseChecks) throw Error(falseChecks);

    this.assertNotDismissedBefore(report, path);
    if (!report.distinct) this.assertNotSimilarToKnown(report, path);

    const actions = history.actionsSince(firstStep);
    const weakness = explainWeakChecks(report.checks, actions);
    if (weakness) throw Error(weakness);
    const finding = this.createFinding(report, stepNumber, path, actions, logs);
    const accountId = accountIdOf(this.options.tester);
    // An account from before from_step has to stay the one that exists.
    if (history.isFirstTypedSince(report.from_step, accountId)) finding.repro.accountId = accountId;
    return { finding, actions };
  }

  /** The finding of this session that already describes the same defect. Testers work at the same time. */
  findDuplicate({ title, path, repro }: Finding) {
    const { store, session } = this.options;
    return store
      .list('findings', session.id)
      .find((known) => this.isSameUser(known) && isDuplicate(known, { title, path }, repro.checks));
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

  private assertNotDismissedBefore({ title, checks, distinct }: BugReport, path: string) {
    const { store, session } = this.options;
    const isDismissedInProject = (finding: Finding) =>
      finding.triage === 'dismissed' && store.get('sessions', finding.sessionId).projectId === session.projectId;
    const known = store
      .list('findings')
      .filter((finding) => isDismissedInProject(finding) && (this.isSameUser(finding) || !distinct))
      .find((finding) => isDuplicate(finding, { title, path }, checks));
    if (known) throw Error('Already known: ' + known.title + this.explainOtherUser(known));
  }

  private explainOtherUser(known: Finding) {
    if (this.isSameUser(known)) return '';
    const user = known.signInAs ? `as "${known.signInAs}"` : 'signed out';
    return ` It was found ${user}. If the defect is that your user can see or do this too, report again with distinct: true.`;
  }

  private assertNotSimilarToKnown({ title, checks }: BugReport, path: string) {
    const { store, session } = this.options;
    const similar = store
      .list('findings', session.id)
      .find(
        (finding) =>
          isSimilar(finding, { title, path }) ||
          (!this.isSameUser(finding) && isDuplicate(finding, { title, path }, checks)),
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
