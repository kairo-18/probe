import { AndroidSessions } from '../android/android-sessions.ts';
import type { OpenAndroidDevice, OpenSignInDevice } from '../android/device.ts';
import type {
  Finding,
  Project,
  LaunchInput,
  LaunchPlan,
  ModelInfo,
  SessionSummary,
  Settings,
  StartedAction,
} from '@probe/contract';
import { findTokens } from '../browser/browser-state.ts';
import type { OpenTarget } from '../browser/browser-tab.ts';
import { emptyMap } from '../exploration/exploration-map.ts';
import type { HarnessRegistry } from '../harness/harness-registry.ts';
import type { Store } from '../storage/store.ts';
import type { AcceptedReport } from '../tester/bug-reporter.ts';
import { ActiveSession } from './active-session.ts';
import { createLaunchPlan } from './launch-plan.ts';
import { createSession } from './new-session.ts';
import { assertTargetUsable, findOrCreateProject, resolveTargetUrl } from '../projects/target-project.ts';
import type { ReadEncryptionKey } from '../sign-in/encryption-key.ts';
import type { SavedSignIns } from '../sign-in/saved-sign-ins.ts';
import { findSavedUsers } from '../shared/sign-in-users.ts';
import type { ProjectServers } from '../projects/project-servers.ts';
import { TesterStartQueue } from './tester-start-queue.ts';

export interface SessionManagerOptions {
  store: Store;
  openAndroidDevice?: OpenAndroidDevice;
  openSignInDevice?: OpenSignInDevice;
  readSignInKey: ReadEncryptionKey;
  harnesses: HarnessRegistry;
  projectServers: ProjectServers;
  signIns: SavedSignIns;
  shutdown: AbortSignal;
  /** Replaces the setting for this engine, e.g. from the command line. */
  verifyReplays?: Settings['verifyReplays'];
  getEngineUrl: () => string;
  openTarget: OpenTarget;
  publishFrame: (testerId: string, jpeg: Buffer) => void;
  publishAction: (sessionId: string, action: StartedAction) => void;
  verifyFinding: (report: AcceptedReport) => Promise<Finding>;
}

/** Plans and launches sessions, and finds the testers that are active in this engine. */
export class SessionManager {
  readonly android: AndroidSessions;
  private readonly options: SessionManagerOptions;
  private readonly activeSessions = new Map<string, ActiveSession>();
  private readonly startQueue: TesterStartQueue;
  private readonly pendingPrepares = new Set<Promise<void>>();

  constructor(options: SessionManagerOptions) {
    this.options = options;
    this.android = new AndroidSessions(options);
    this.startQueue = new TesterStartQueue(options.shutdown);
  }

  async plan(input: LaunchInput): Promise<LaunchPlan> {
    const targetUrl = resolveTargetUrl(this.options.store, input.target);
    const model = await this.options.harnesses.findModel(input.modelRef);
    return createLaunchPlan(input, targetUrl, model);
  }

  async launch(request: LaunchInput): Promise<SessionSummary> {
    const { store, harnesses, shutdown } = this.options;
    const createdAt = Date.now();
    assertEveryUserGetsTester(request);
    const targetUrl = resolveTargetUrl(store, request.target);
    const settings = this.readSettings();
    const model = await harnesses.findModel(request.modelRef);
    assertModelUsable(model);
    await assertTargetUsable(targetUrl, settings.localOnly, request);
    shutdown.throwIfAborted();

    const project = findOrCreateProject(store, request.target, allRequestedUsers(request));
    const users = findSavedUsers(project.signIns, allRequestedUsers(request));
    const canonicalByLower = new Map(users.map((user) => [user.name.toLowerCase(), user.name]));
    const input = canonicalizeUsers(request, canonicalByLower);
    const { testers: testerPlans } = createLaunchPlan(input, targetUrl, model);
    const usedNames = store.listProjectSessions(project.id).map((known) => known.name);
    const session = createSession({ input, project, targetUrl, model, testerPlans, createdAt, usedNames });
    const testerTasks = new Map(session.testers.map((tester, index) => [tester.id, testerPlans[index]?.task ?? '']));
    const activeSession = this.activate(session, { input, model, settings, testerTasks });

    const preparing = this.prepareTarget(project, activeSession)
      .then(
        () => this.startQueue.add(activeSession.runs),
        (error: Error) => {
          for (const run of activeSession.runs) void run.stop('error', error.message);
        },
      )
      .finally(() => this.pendingPrepares.delete(preparing));
    this.pendingPrepares.add(preparing);
    return store.summarize(session);
  }

  /** The app must run, and accept the sign-in of every user, before the first tester opens it. */
  private async prepareTarget(project: Project, activeSession: ActiveSession) {
    const { projectServers, signIns } = this.options;
    const { session } = activeSession;
    await projectServers.ensureReady(project, () => activeSession.areAllStopped());
    for (const tester of session.testers) {
      const { signInId } = tester;
      if (!signInId || activeSession.signInStates.has(signInId) || activeSession.areAllStopped()) continue;
      activeSession.signInStates.set(signInId, await signIns.readWorkingState(project.id, tester, session.targetUrl));
    }
  }

  isActive(sessionId: string) {
    return this.android.active?.session.id === sessionId || this.activeSessions.has(sessionId);
  }

  /** Tokens already loaded for every signed-in user of an active session, or undefined if incomplete/inactive. */
  readActiveSignInTokens(sessionId: string) {
    const active = this.activeSessions.get(sessionId);
    if (!active) return undefined;
    for (const tester of active.session.testers) {
      if (tester.signInAs && (!tester.signInId || !active.signInStates.has(tester.signInId))) return undefined;
    }
    return [...active.signInStates.values()].flatMap(findTokens);
  }

  usesProject(projectId: string) {
    return (
      this.android.active?.session.projectId === projectId ||
      this.android.signIns.usesProject(projectId) ||
      [...this.activeSessions.values()].some(({ session }) => session.projectId === projectId)
    );
  }

  /** The live session while its testers run, otherwise the stored copy. */
  getSession(sessionId: string) {
    if (this.android.active?.session.id === sessionId) return this.android.active.session;
    return this.activeSessions.get(sessionId)?.session ?? this.options.store.get('sessions', sessionId);
  }

  renameSession(sessionId: string, name: string) {
    const session = this.getSession(sessionId);
    if (!session.endedAt && !this.isActive(sessionId)) throw Error('Another Probe is running this session.');
    session.name = name;
    this.options.store.saveSession(session);
    return session;
  }

  /** The testers of an active session, or the one with this id. Throws when there are none. */
  selectRuns(sessionId: string, testerId?: string) {
    const android = this.android.active;
    const runs = android?.session.id === sessionId ? [android] : (this.activeSessions.get(sessionId)?.runs ?? []);
    const selected = runs.filter((run) => !testerId || run.tester.id === testerId);
    if (!selected.length) throw Error('Tester not active in this engine');
    return selected;
  }

  findRunByMcpPath(path: string) {
    const active = this.android.active;
    if (active && path === '/mcp/' + active.mcpPathId) return active;
    return this.allRuns().find((run) => path === '/mcp/' + run.mcpPathId);
  }

  async stopAll() {
    await Promise.allSettled([
      this.android.active?.stop('user-stopped'),
      this.android.settled(),
      ...this.allRuns().map((run) => run.stop('user-stopped')),
    ]);
  }

  /** Waits for testers that were still starting when they were stopped. */
  async startsSettled() {
    await Promise.allSettled([...this.pendingPrepares, this.startQueue.settled()]);
  }

  private allRuns() {
    return [...this.activeSessions.values()].flatMap((activeSession) => activeSession.runs);
  }

  private readSettings(): Settings {
    const { store, verifyReplays } = this.options;
    const { settings } = store;
    return { ...settings, verifyReplays: verifyReplays ?? settings.verifyReplays };
  }

  /** Saves the session and creates its testers, which wait to be started. */
  private activate(
    session: SessionSummary,
    {
      input,
      model,
      settings,
      testerTasks,
    }: { input: LaunchInput; model: ModelInfo; settings: Settings; testerTasks: Map<string, string> },
  ) {
    const { store, harnesses, projectServers, getEngineUrl, openTarget, publishFrame, publishAction, verifyFinding } =
      this.options;
    const map = emptyMap();
    store.createSessionStorage(session.id, settings.recordingsDir, map);
    const activeSession = new ActiveSession({
      session,
      map,
      store,
      testerTasks,
      environment: {
        settings,
        instructions: input.instructions,
        model,
        adapter: harnesses.adapterFor(model.harness),
        engineUrl: getEngineUrl(),
        openTarget,
        publishFrame,
        publishAction,
        verifyFinding,
      },
      onSessionEnd: () => {
        this.activeSessions.delete(session.id);
        projectServers.stopIfUnused(session.projectId);
      },
      onTesterEnd: (run) => {
        this.startQueue.release(run);
        this.startQueue.startNext();
      },
    });
    this.activeSessions.set(session.id, activeSession);
    store.saveSession(session);
    return activeSession;
  }
}

/** Otherwise a user that was asked for would silently not be tested. */
function assertEveryUserGetsTester({ signInAs = [], testers, customTesters }: LaunchInput) {
  if (!customTesters && signInAs.length > testers)
    throw Error(`${signInAs.length} users need at least ${signInAs.length} testers. Add testers, or use fewer users.`);
}

function allRequestedUsers({ signInAs = [], customTesters = [] }: LaunchInput) {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const name of [...signInAs, ...customTesters.map((tester) => tester.signInAs ?? '')]) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(trimmed);
  }
  return names;
}

function canonicalizeUsers(request: LaunchInput, canonicalByLower: Map<string, string>): LaunchInput {
  const resolve = (name: string) => canonicalByLower.get(name.toLowerCase()) ?? name;
  return {
    ...request,
    signInAs: request.signInAs?.map(resolve),
    customTesters: request.customTesters?.map((tester) =>
      tester.signInAs ? { ...tester, signInAs: resolve(tester.signInAs) } : tester,
    ),
  };
}

function assertModelUsable(model: ModelInfo | undefined): asserts model is ModelInfo {
  if (!model || model.policy === 'blocked') throw Error(model?.policyNote || 'Select an available model');
}
