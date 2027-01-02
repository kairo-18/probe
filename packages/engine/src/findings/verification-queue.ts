import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Finding, ReplayAction, SessionSummary } from '@probe/contract';
import type { OpenTarget } from '../browser/browser-tab.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';
import { SecretMask } from '../safety/secret-mask.ts';
import type { ProjectServers } from '../projects/project-servers.ts';
import type { Store } from '../storage/store.ts';
import type { SavedSignIns } from '../sign-in/saved-sign-ins.ts';
import { type LongerRepro, type ReplayRequest, verifyByReplay } from './replay-verification.ts';

const MAX_CONCURRENT = 2;

export interface VerificationQueueOptions {
  store: Store;
  projectServers: ProjectServers;
  signIns: SavedSignIns;
  shutdown: AbortSignal;
  openTarget: OpenTarget;
  isSessionActive: (sessionId: string) => boolean;
  readActiveSignInTokens?: (sessionId: string) => string[] | undefined;
}

export interface VerificationRequest {
  finding: Finding;
  actions: ReplayAction[];
  longerRepro?: LongerRepro;
  /** Another deployment to replay against. The outcome is then returned but not saved. */
  otherUrl?: string;
  regression?: ReplayRequest['regression'];
}

/** Replays findings in the background, a few at a time. */
export class VerificationQueue {
  private readonly options: VerificationQueueOptions;
  /** Unfinished verifications, with the project each one needs. */
  private readonly unfinished = new Map<Promise<Finding>, string>();
  private readonly waiting: (() => void)[] = [];
  private readonly idleTimers = new Map<string, NodeJS.Timeout>();
  private activeCount = 0;

  constructor(options: VerificationQueueOptions) {
    this.options = options;
  }

  verify(request: VerificationRequest): Promise<Finding> {
    const { store, projectServers } = this.options;
    const session = store.get('sessions', request.finding.sessionId);
    clearTimeout(this.idleTimers.get(session.projectId));
    this.idleTimers.delete(session.projectId);
    const verification = this.runWhenFree(() => this.replay(request, session));
    this.unfinished.set(verification, session.projectId);
    const finish = () => {
      this.unfinished.delete(verification);
      // Leave a short gap for the next sequential Run all request.
      const { projectId } = session;
      if (this.usesProject(projectId)) return;
      if (!request.regression || this.options.shutdown.aborted) return projectServers.stopIfUnused(projectId);
      const timer = setTimeout(() => {
        this.idleTimers.delete(projectId);
        projectServers.stopIfUnused(projectId);
      }, 1000);
      this.idleTimers.set(projectId, timer.unref());
    };
    void verification.then(finish, finish);
    return verification;
  }

  usesProject(projectId: string) {
    return [...this.unfinished.values()].includes(projectId);
  }

  async settled() {
    await Promise.allSettled(this.unfinished.keys());
    for (const timer of this.idleTimers.values()) clearTimeout(timer);
    this.idleTimers.clear();
  }

  private async runWhenFree<T>(job: () => Promise<T>) {
    if (this.activeCount >= MAX_CONCURRENT) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.activeCount++;
    try {
      return await job();
    } finally {
      this.activeCount--;
      this.waiting.shift()?.();
    }
  }

  private async replay(request: VerificationRequest, session: SessionSummary) {
    const { finding, actions, longerRepro, otherUrl, regression } = request;
    const { store, signIns, shutdown, openTarget } = this.options;
    const isSaved = !otherUrl && !regression;
    const targetUrl = otherUrl || session.targetUrl;
    let secretTokens: string[] = [];
    try {
      shutdown.throwIfAborted();
      if (!otherUrl) await this.startProjectIfNeeded(session);
      // A signed-out replay would miss the bug, which would then look fixed.
      const tester = session.testers.find(({ id }) => id === finding.testerId);
      const signInState = tester?.signInAs
        ? await signIns.readWorkingState(session.projectId, tester, targetUrl)
        : undefined;
      secretTokens = await this.loadSessionTokens(session);
      return await verifyByReplay(openTarget, {
        finding,
        targetUrl,
        localOnly: store.settings.localOnly,
        instructions: session.instructions,
        blockedPaths: session.blockedPaths,
        maskSecrets: store.settings.maskSecrets,
        signInState,
        secretTokens,
        actions,
        longerRepro,
        regression,
        saveScreenshot: isSaved ? (jpeg) => saveReplayScreenshot(store, session.id, jpeg) : undefined,
        onProgress: () => {
          if (isSaved) this.saveProgress(finding);
        },
        signal: shutdown,
      });
    } catch (error) {
      if (isSaved) {
        const mask = new SecretMask(store.settings.maskSecrets);
        for (const token of secretTokens) mask.secretValues.add(token);
        finding.verification = shutdown.aborted ? 'Interrupted' : 'Verification error';
        finding.verificationNote = mask.maskText(String(error)).split('\n')[0]!.slice(0, 250);
        this.saveProgress(finding);
      }
      throw error;
    }
  }

  /** Loads masking tokens for all saved users in the session; fails closed if masks are required and unavailable. */
  private async loadSessionTokens(session: SessionSummary): Promise<string[]> {
    const { store, signIns, readActiveSignInTokens } = this.options;
    if (!store.settings.maskSecrets || !session.testers.some((tester) => tester.signInAs)) return [];
    const activeTokens = readActiveSignInTokens?.(session.id);
    if (activeTokens) return activeTokens;
    return signIns.readSessionTokens(session.projectId, session.testers);
  }

  /** While the session is active its project already runs. */
  private async startProjectIfNeeded(session: SessionSummary) {
    const { store, projectServers, isSessionActive } = this.options;
    if (isSessionActive(session.id)) return;
    const project = store.listProjects().find((candidate) => candidate.id === session.projectId);
    if (project?.url !== session.targetUrl || !project.startCommand) return;
    await assertUrlInScope(session.targetUrl, store.settings.localOnly);
    await projectServers.ensureReady(project);
  }

  /** The user may have triaged or sent the finding while it was replayed: keep that. */
  private saveProgress(finding: Finding) {
    const { store } = this.options;
    const {
      verification,
      verificationNote,
      replays,
      runsText,
      verifiedAt,
      checkedAt,
      repro,
      replayScreenshot,
      shorterSteps,
    } = finding;
    const saved = store.updateFinding(finding.id, (current) => {
      Object.assign(current, {
        verification,
        verificationNote,
        replays,
        runsText,
        verifiedAt,
        checkedAt,
        repro,
        replayScreenshot,
        shorterSteps,
      });
    });
    Object.assign(finding, saved);
  }
}

function saveReplayScreenshot(store: Store, sessionId: string, jpeg: Buffer) {
  const file = crypto.randomUUID() + '.jpg';
  try {
    writeFileSync(join(store.sessionFolder(sessionId), file), jpeg, { flag: 'wx', mode: 0o600 });
    return file;
  } catch {
    // A missing screenshot must not hide the blocked step.
    return undefined;
  }
}
