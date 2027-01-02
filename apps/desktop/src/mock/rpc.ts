import {
  ELECTRON_PROTOCOL,
  type Finding,
  type LaunchInput,
  type Project,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type SessionTarget,
  type SignInUser,
  type SteerNote,
  type Strategy,
} from '@probe/contract';
import { RpcFailure } from '../api/client.ts';
import { bareUrl, isDesktopApp } from '../lib/format.ts';
import { planCommand, planTesters } from '../lib/plan.ts';
import { HOST, type ScriptId } from './data.ts';
import { exportText, fixPrompt } from './export-text.ts';
import { FIX_AGENTS, mockHarnesses } from './harnesses.ts';
import {
  findFinding,
  findSession,
  isTesterActive,
  type MockSession,
  type MockTester,
  type MockWorld,
} from './mock-world.ts';
import { pushSession } from './playback.ts';
import { listProjectBugs } from './project-bugs.ts';
import { toDetail, toSummary, toSummaryWithTicks } from './recording.ts';

const STORAGE_BYTES = 4.2 * 1024 ** 3;
const VERIFICATION_MS = 2500;
const LOCAL_ADDRESS = /^https?:\/\/(localhost|127\.|10\.|192\.168\.|[\w-]+\.local)/;
const SCRIPT_OF_STRATEGY: Record<Strategy, ScriptId> = {
  exploratory: 'explore',
  functional: 'explore',
  'edge-cases': 'edge',
  responsive: 'responsive',
};

export type MockRpc = { [M in RpcMethod]: (params: RpcParams<M>) => RpcResult<M> | Promise<RpcResult<M>> };

/** The engine's methods on scripted data. `onLaunch` is called when a session was added. */
export function createMockRpc(world: MockWorld, onLaunch: () => void): MockRpc {
  const harnesses = mockHarnesses(world.scenario);
  const hasAgents = world.scenario !== 'empty' && world.scenario !== 'noharness';
  const findModel = (ref: string) => harnesses.flatMap((harness) => harness.models).find((model) => model.ref === ref);

  return {
    'android.launch': refuseAndroid,
    'android.verify': refuseAndroid,
    'android.regression': refuseAndroid,
    'android.signIn.open': refuseAndroid,
    'android.signIn.closed': () => null,
    'android.signIn.save': refuseAndroid,
    'android.signIn.cancel': () => null,
    'app.bootstrap': () => ({
      version: '0.1.0',
      projects: world.projects,
      sessions: world.sessions.map((session) => toSummaryWithTicks(world, session)),
      settings: world.settings,
      storageBytes: STORAGE_BYTES,
    }),
    'harness.list': () => ({ harnesses, fixAgents: hasAgents ? FIX_AGENTS : [] }),
    'storage.stats': () => ({ recordingsDir: world.settings.recordingsDir, bytes: STORAGE_BYTES }),
    'settings.update': ({ patch }) => {
      world.settings = { ...world.settings, ...patch };
      return world.settings;
    },

    'project.create': (values) => addProject(world, { ...values, kind: 'project', signIns: [] }),
    'project.update': ({ id, patch }) => {
      setProjects(
        world,
        world.projects.map((project) => (project.id === id ? { ...project, ...patch } : project)),
      );
      return world.projects.find((project) => project.id === id)!;
    },
    'project.remove': ({ id }) => {
      for (const session of world.sessions)
        if (session.projectId === id) world.push({ type: 'session.removed', id: session.id });
      world.sessions = world.sessions.filter((session) => session.projectId !== id);
      setProjects(
        world,
        world.projects.filter((project) => project.id !== id),
      );
      return null;
    },

    'project.bugs': ({ projectId }) =>
      listProjectBugs(world.sessions.filter((session) => session.projectId === projectId)),

    // The window itself cannot be shown: it stays open until it is saved or cancelled.
    'signIn.open': ({ target, name }) => {
      const url = target.mode === 'url' || target.mode === 'create' ? target.url : '';
      const project = findOrAddProject(world, { target }, url);
      world.signInProjectId = project.id;
      world.signInUserName = name ?? nextFreeName(project.signIns);
      return project;
    },
    'signIn.closed': () =>
      new Promise((resolve) => {
        world.onSignInClosed = () => resolve(null);
      }),
    'signIn.save': () => {
      const { signInProjectId, signInUserName: name } = world;
      const project = changeSignIns(world, signInProjectId, (users) =>
        users.some((user) => isSameName(user.name, name))
          ? users.map((user) => (isSameName(user.name, name) ? { ...user, savedAt: world.now } : user))
          : [...users, { id: world.createId('u'), name, savedAt: world.now }],
      );
      world.onSignInClosed();
      return project;
    },
    'signIn.cancel': () => {
      world.onSignInClosed();
      return null;
    },
    'signIn.remove': ({ projectId, userId }) =>
      changeSignIns(world, projectId, (users) => users.filter((user) => user.id !== userId)),

    'session.plan': (input) => {
      const { target, testers, maxMinutes, budgetUsd, modelRef } = input;
      const targetName =
        target.mode === 'project'
          ? (world.projects.find((project) => project.id === target.projectId)?.name ?? '')
          : addressOf(target);
      const isBilled = findModel(modelRef)?.billing === 'api';
      return {
        testers: planTesters(input.strategies, input.viewports, testers, input.signInAs, input.customTesters),
        estimateUsd: isBilled ? Math.min(budgetUsd, testers * maxMinutes * 0.11) : null,
        command: planCommand(input, targetName, modelRef),
      };
    },
    'session.launch': (input) => {
      const url = resolveTargetUrl(world, input);
      if (world.settings.localOnly && !isDesktopApp(url) && !LOCAL_ADDRESS.test(url))
        throw new RpcFailure(
          'not-local',
          bareUrl(url) + ' is not a local address. Turn off “Local addresses only” in Settings to test it.',
        );
      const project = findOrAddProject(world, input, url);
      const model = findModel(input.modelRef);
      const session = createSession(world, input, {
        projectId: project.id,
        url,
        billing: model?.billing ?? 'unknown',
        modelLabel: model?.label ?? '',
      });
      world.sessions = [session, ...world.sessions];
      const summary = toSummaryWithTicks(world, session);
      world.push({ type: 'session', session: summary });
      onLaunch();
      return summary;
    },
    'session.get': ({ id }) => toDetail(world, findSession(world, id)),
    'session.frames': () => ({ file: null, frames: [] }),
    'session.remove': ({ id }) => {
      world.sessions = world.sessions.filter((session) => session.id !== id);
      world.push({ type: 'session.removed', id });
      return null;
    },
    'session.rename': ({ id, name }) => {
      const session = findSession(world, id);
      session.name = name;
      pushSession(world, session);
      return toSummary(world, session);
    },
    'session.pause': ({ id, testerId }) =>
      changeTesters(world, id, testerId, (tester) => {
        if (tester.status === 'running') tester.status = 'paused';
      }),
    'session.resume': ({ id, testerId }) =>
      changeTesters(world, id, testerId, (tester) => {
        if (tester.status === 'paused') tester.status = 'running';
      }),
    'session.stop': ({ id, testerId }) =>
      changeTesters(world, id, testerId, (tester) => {
        if (isTesterActive(tester)) tester.status = 'stopped';
      }),
    'session.steer': ({ id, testerId, text }) => {
      const tester = findSession(world, id).testers.find((candidate) => candidate.id === testerId)!;
      const note: SteerNote = {
        id: world.createId('note'),
        testerId,
        k: tester.stepIndex,
        t: tester.clockSeconds * 1000,
        text,
        status: 'queued',
      };
      tester.notes.push(note);
      return { ...note };
    },

    'regression.list': ({ projectId }) =>
      world.sessions
        .filter((session) => session.projectId === projectId)
        .flatMap((session) => session.findings.filter((finding) => finding.regression)),
    'regression.save': ({ id, expectedText }) => {
      const { finding } = findFinding(world, id);
      if (expectedText === finding.regression?.expectedText) return { ...finding };
      return updateFinding(world, id, { regression: expectedText ? { expectedText } : undefined });
    },
    'regression.run': ({ id }) => {
      const { finding } = findFinding(world, id);
      return updateFinding(world, id, {
        regression: { ...finding.regression!, lastRun: { at: world.now, status: 'Bug present', note: '' } },
      });
    },
    'finding.triage': ({ id, triage }) => updateFinding(world, id, { triage }),
    'finding.verify': ({ id }) => {
      // A bug that was sent to an agent counts as fixed.
      const { sentHistory, verification, wasVerified = verification === 'Verified' } = findFinding(world, id).finding;
      const isFixed = wasVerified && sentHistory.length > 0;
      const result: Partial<Finding> = isFixed
        ? { verification: 'No longer reproduces', runsText: '0 of 3 replays' }
        : { verification: 'Verified', runsText: '3 of 3 replays' };
      const patch = { ...result, wasVerified, verificationNote: null };
      setTimeout(() => updateFinding(world, id, patch), VERIFICATION_MS);
      return updateFinding(world, id, {
        verification: 'Verifying',
        runsText: '0 of 3 replays',
        shorterSteps: undefined,
        replayScreenshot: undefined,
      });
    },
    'finding.export': ({ ids, format }) => ({ text: exportText(world, ids, format) }),
    'finding.openSource': () => {
      throw new RpcFailure('mock', 'In the app, this opens the file in your editor.');
    },
    'finding.agentPrompt': ({ ids }) => ({ text: fixPrompt(world, ids) }),
    'finding.send': ({ ids, agent }) =>
      ids.map((id) => {
        const { sentHistory } = findFinding(world, id).finding;
        return updateFinding(world, id, {
          triage: 'accepted',
          sentHistory: [...sentHistory, { agent, at: world.now }],
        });
      }),
  };
}

/** The sample data has no Android run, and inventing one would look like a result. */
const refuseAndroid = (): never => {
  throw new RpcFailure('mock', 'The sample data cannot run Android apps. Start Probe with its engine.');
};

// ---------- projects ----------
function setProjects(world: MockWorld, projects: Project[]): void {
  world.projects = projects;
  world.push({ type: 'projects', projects });
}

const isSameName = (first: string, second: string): boolean => first.toLowerCase() === second.toLowerCase();

function nextFreeName(users: SignInUser[]): string {
  let number = 1;
  while (users.some((user) => isSameName(user.name, 'User ' + number))) number++;
  return 'User ' + number;
}

function changeSignIns(world: MockWorld, projectId: string, change: (users: SignInUser[]) => SignInUser[]): Project {
  setProjects(
    world,
    world.projects.map((project) =>
      project.id === projectId ? { ...project, signIns: change(project.signIns) } : project,
    ),
  );
  return world.projects.find((project) => project.id === projectId)!;
}

function addProject(world: MockWorld, values: Omit<Project, 'id' | 'createdAt'>): Project {
  const project = { ...values, id: world.createId('p'), createdAt: world.now };
  setProjects(world, [...world.projects, project]);
  return project;
}

const addressOf = (target: Exclude<SessionTarget, { mode: 'project' }>): string =>
  target.mode === 'electron' ? `${ELECTRON_PROTOCOL}//${target.path}` : target.url;

function resolveTargetUrl(world: MockWorld, { target }: LaunchInput): string {
  if (target.mode !== 'project') return addressOf(target);
  return world.projects.find((project) => project.id === target.projectId)?.url ?? HOST;
}

function findOrAddProject(world: MockWorld, { target }: Pick<LaunchInput, 'target'>, url: string): Project {
  if (target.mode === 'project') return world.projects.find((project) => project.id === target.projectId)!;
  const name = target.mode === 'create' ? target.name : bareUrl(url);
  const existing = world.projects.find((project) => project.name === name);
  if (existing) return existing;
  if (target.mode === 'url')
    return addProject(world, { name, path: null, startCommand: null, url, kind: 'url', signIns: [] });
  const { path } = target;
  const startCommand = target.mode === 'create' ? target.startCommand : null;
  return addProject(world, { name, path, startCommand, url, kind: 'project', signIns: [] });
}

// ---------- sessions ----------
function createSession(
  world: MockWorld,
  input: LaunchInput,
  resolved: Pick<MockSession, 'projectId' | 'url' | 'billing' | 'modelLabel'>,
): MockSession {
  const id = world.createId('n');
  const firstTask = input.customTesters?.map((tester) => tester.task?.trim() ?? '').find(Boolean) ?? '';
  const firstPhrase = (input.instructions.trim() || firstTask || bareUrl(resolved.url)).split(/[.,\n]/)[0]!;
  return {
    ...resolved,
    id,
    name: firstPhrase.slice(0, 80),
    instructions: input.instructions.replace(/(password )\S+/, '$1[masked]'),
    createdAt: world.now,
    endedAt: null,
    endReason: null,
    budgetUsd: input.budgetUsd,
    maxMinutes: input.maxMinutes,
    maxTokens: input.maxTokens,
    baseCostUsd: 0,
    modelRef: input.modelRef,
    findings: [],
    testers: planTesters(input.strategies, input.viewports, input.testers, input.signInAs, input.customTesters).map(
      (plan, index) => ({
        id: id + '-' + index,
        name: plan.name,
        role: plan.role,
        signInAs: plan.signInAs,
        task: plan.task,
        strategy: plan.strategy,
        script: SCRIPT_OF_STRATEGY[plan.strategy],
        stepIndex: 0,
        clockSeconds: 0,
        w: plan.w,
        h: plan.h,
        modelLabel: resolved.modelLabel,
        status: 'running',
        statusReason: null,
        notes: [],
      }),
    ),
  };
}

/** Changes one tester, or all of them. The session ends with its last tester. */
function changeTesters(
  world: MockWorld,
  sessionId: string,
  testerId: string | undefined,
  change: (tester: MockTester) => void,
): null {
  const session = findSession(world, sessionId);
  session.testers.filter((tester) => !testerId || tester.id === testerId).forEach(change);
  const canContinue = session.testers.some((tester) => tester.status === 'running' || tester.status === 'paused');
  if (!canContinue) {
    session.endedAt ??= world.now;
    session.endReason ??= 'user-stopped';
  }
  pushSession(world, session);
  return null;
}

// ---------- findings ----------
function updateFinding(world: MockWorld, id: string, patch: Partial<Finding>): Finding {
  const { session, finding } = findFinding(world, id);
  Object.assign(finding, patch);
  world.push({ type: 'finding', sessionId: session.id, finding: { ...finding }, isNew: false });
  pushSession(world, session);
  return { ...finding };
}
