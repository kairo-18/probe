import type { Browser } from 'playwright-core';
import type {
  Finding,
  LaunchInput,
  LaunchPlan,
  ModelInfo,
  Project,
  ReplayAction,
  SessionSummary,
  Settings,
} from '@probe/contract';
import { emptyMap } from '../exploration/exploration-map.ts';
import type { HarnessRegistry } from '../harness/harness-registry.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';
import type { Store } from '../storage/store.ts';
import { ActiveSession } from './active-session.ts';
import { createLaunchPlan } from './launch-plan.ts';
import { createSession } from './new-session.ts';
import type { ProjectServers } from '../projects/project-servers.ts';
import { TesterStartQueue } from './tester-start-queue.ts';

export interface SessionManagerOptions {
  store: Store;
  harnesses: HarnessRegistry;
  projectServers: ProjectServers;
  shutdown: AbortSignal;
  /** Replaces the setting for this engine, e.g. from the command line. */
  verifyReplays?: Settings['verifyReplays'];
  getEngineUrl: () => string;
  getBrowser: () => Promise<Browser>;
  publishFrame: (testerId: string, jpeg: Buffer) => void;
  verifyFinding: (finding: Finding, actions: ReplayAction[]) => Promise<Finding>;
}

/** Plans and launches sessions, and finds the testers that are active in this engine. */
export class SessionManager {
  private readonly options: SessionManagerOptions;
  private readonly activeSessions = new Map<string, ActiveSession>();
  private readonly startQueue: TesterStartQueue;

  constructor(options: SessionManagerOptions) {
    this.options = options;
    this.startQueue = new TesterStartQueue(options.shutdown);
  }

  async plan(input: LaunchInput): Promise<LaunchPlan> {
    const targetUrl = this.resolveTargetUrl(input);
    const model = await this.options.harnesses.findModel(input.modelRef);
    return createLaunchPlan(input, targetUrl, model);
  }

  async launch(input: LaunchInput): Promise<SessionSummary> {
    const { store, harnesses, projectServers, shutdown } = this.options;
    const targetUrl = this.resolveTargetUrl(input);
    const settings = this.readSettings();
    const model = await harnesses.findModel(input.modelRef);
    assertModelUsable(model);
    await assertUrlInScope(targetUrl, settings.localOnly);
    shutdown.throwIfAborted();

    const project = this.findOrCreateProject(input, targetUrl);
    const { testers: testerPlans } = createLaunchPlan(input, targetUrl, model);
    const session = createSession({ input, project, targetUrl, model, testerPlans });
    const activeSession = this.activate(session, { input, model, settings });

    void projectServers
      .ensureReady(project, () => activeSession.areAllStopped())
      .then(
        () => this.startQueue.add(activeSession.runs),
        (error) => {
          for (const run of activeSession.runs) void run.fail(String(error));
        },
      );
    return store.summarize(session);
  }

  isActive(sessionId: string) {
    return this.activeSessions.has(sessionId);
  }

  usesProject(projectId: string) {
    return [...this.activeSessions.values()].some(({ session }) => session.projectId === projectId);
  }

  /** The live session while its testers run, otherwise the stored copy. */
  getSession(sessionId: string) {
    return this.activeSessions.get(sessionId)?.session ?? this.options.store.get('sessions', sessionId);
  }

  /** The testers of an active session, or the one with this id. Throws when there are none. */
  selectRuns(sessionId: string, testerId?: string) {
    const runs = this.activeSessions.get(sessionId)?.runs ?? [];
    const selected = runs.filter((run) => !testerId || run.tester.id === testerId);
    if (!selected.length) throw Error('Tester not active in this engine');
    return selected;
  }

  findRunByMcpPath(path: string) {
    return this.allRuns().find((run) => path === '/mcp/' + run.mcpToken);
  }

  async stopAll() {
    await Promise.allSettled(this.allRuns().map((run) => run.stop('user-stopped')));
  }

  /** Waits for testers that were still starting when they were stopped. */
  async startsSettled() {
    await this.startQueue.settled();
  }

  private allRuns() {
    return [...this.activeSessions.values()].flatMap((activeSession) => activeSession.runs);
  }

  private readSettings(): Settings {
    const { store, verifyReplays } = this.options;
    const { settings } = store;
    return { ...settings, verifyReplays: verifyReplays ?? settings.verifyReplays };
  }

  private resolveTargetUrl({ target }: LaunchInput) {
    return target.mode === 'project' ? this.options.store.get('projects', target.projectId).url : target.url;
  }

  /** Sessions on a bare URL are grouped under one hidden project per site. */
  private findOrCreateProject({ target }: LaunchInput, targetUrl: string): Project {
    const { store } = this.options;
    if (target.mode === 'project') return store.get('projects', target.projectId);

    const base = { id: crypto.randomUUID(), createdAt: Date.now(), url: targetUrl };
    if (target.mode === 'create') {
      const { name, path, startCommand } = target;
      return store.saveProject({
        ...base,
        kind: 'project',
        name,
        path: path || null,
        startCommand: startCommand || null,
      });
    }
    const { origin, host } = new URL(targetUrl);
    const existing = store
      .listProjects()
      .find((project) => project.kind === 'url' && new URL(project.url).origin === origin);
    return existing ?? store.saveProject({ ...base, kind: 'url', name: host, path: null, startCommand: null });
  }

  /** Saves the session and creates its testers, which wait to be started. */
  private activate(
    session: SessionSummary,
    { input, model, settings }: { input: LaunchInput; model: ModelInfo; settings: Settings },
  ) {
    const { store, harnesses, projectServers, getEngineUrl, getBrowser, publishFrame, verifyFinding } = this.options;
    const map = emptyMap();
    store.createSessionStorage(session.id, settings.recordingsDir, map);
    const activeSession = new ActiveSession({
      session,
      map,
      store,
      environment: {
        settings,
        instructions: input.instructions,
        model,
        adapter: harnesses.adapterFor(model.harness),
        engineUrl: getEngineUrl(),
        getBrowser,
        publishFrame,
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

function assertModelUsable(model: ModelInfo | undefined): asserts model is ModelInfo {
  if (!model || model.policy === 'blocked') throw Error(model?.policyNote || 'Select an available model');
}
