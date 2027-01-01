import { isAndroidAddress } from '../android/android-project.ts';
import { accountText, androidInput, androidSignInInput, apkPath } from '../android/inputs.ts';
import { runAndroidRegression, runRegression, saveRegression } from './regressions.ts';
import { mkdirSync } from 'node:fs';
import { ZodError } from 'zod';
import type { RpcMethod, RpcParams, RpcResult, Settings } from '@probe/contract';
import { buildFixPrompt, exportFindings } from '../findings/export-findings.ts';
import { listProjectBugs } from '../findings/project-bugs.ts';
import { openFindingSource } from '../findings/source-editor.ts';
import { sendFindingToAgent, triageFinding, verifyFindingAgain } from './finding-actions.ts';
import type { VerificationQueue } from '../findings/verification-queue.ts';
import type { HarnessRegistry } from '../harness/harness-registry.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';
import type { CallRpc } from '../server/http-server.ts';
import { isElectronAddress } from '../electron/electron-address.ts';
import { assertTargetReachable, findOrCreateProject, resolveTargetUrl } from '../projects/target-project.ts';
import type { SavedSignIns } from '../sign-in/saved-sign-ins.ts';
import type { SessionManager } from '../sessions/session-manager.ts';
import type { Store } from '../storage/store.ts';
import {
  launchInputSchema,
  maskedValuesSchema,
  projectSchema,
  requiredText,
  sessionNameSchema,
  sessionTargetSchema,
  settingsPatchSchema,
  replayUrlSchema,
  triageSchema,
  userNameSchema,
} from './input-schemas.ts';

const ENGINE_VERSION = '0.1.0';

type Handlers = { [M in RpcMethod]: (params: RpcParams<M>) => RpcResult<M> | Promise<RpcResult<M>> };

export interface RpcServices {
  shutdown: AbortSignal;
  dataDir: string;
  store: Store;
  harnesses: HarnessRegistry;
  sessions: SessionManager;
  signIns: SavedSignIns;
  verifications: VerificationQueue;
}

/** Returns the function behind every call of the UI and the CLI. */
export function createRpc(services: RpcServices): CallRpc {
  const runningChecks = new Set<string>();
  function assertIdle(id: string) {
    if (runningChecks.has(id)) throw Error('This check is already running.');
  }
  /** A check cannot be edited, removed or started again while it runs. */
  async function runAlone<T>(id: string, run: () => Promise<T>) {
    assertIdle(id);
    runningChecks.add(id);
    try {
      return await run();
    } finally {
      runningChecks.delete(id);
    }
  }
  const handlers: Handlers = {
    ...createAppHandlers(services),
    ...createAndroidHandlers(services, runAlone),
    ...createProjectHandlers(services),
    ...createSignInHandlers(services),
    ...createSessionHandlers(services),
    ...createFindingHandlers(services),
    'regression.list': ({ projectId }) => services.store.listRegressions(requiredText.parse(projectId)),
    'regression.save': ({ id, expectedText }) => {
      const checkedId = requiredText.parse(id);
      assertIdle(checkedId);
      return saveRegression(
        services.store,
        checkedId,
        expectedText === null ? null : requiredText.max(300).parse(expectedText),
      );
    },
    'regression.run': ({ id }) => {
      const checkedId = requiredText.parse(id);
      return runAlone(checkedId, () => runRegression(services, checkedId));
    },
  };
  return async (method, params) => {
    if (!Object.hasOwn(handlers, method)) throw Error('Unknown method');
    try {
      return await handlers[method](params);
    } catch (error) {
      throw error instanceof ZodError ? Error(describeInvalidInput(error), { cause: error }) : error;
    }
  };
}

function createAndroidHandlers(
  services: RpcServices,
  runAlone: <T>(id: string, run: () => Promise<T>) => Promise<T>,
): HandlersFor<'android'> {
  return {
    'android.launch': (input) => services.sessions.android.launch(androidInput.parse(input)),
    'android.verify': ({ id, apk }) => services.sessions.android.verify(requiredText.parse(id), apkPath.parse(apk)),
    'android.signIn.open': (input) => services.sessions.android.openSignIn(androidSignInInput.parse(input)),
    'android.signIn.closed': async () => {
      await services.sessions.android.signIns.windowClosed();
      return null;
    },
    'android.signIn.save': ({ accountText: text }) =>
      services.sessions.android.signIns.save(accountText.optional().parse(text)),
    'android.signIn.cancel': async () => {
      await services.sessions.android.signIns.cancel();
      return null;
    },
    'android.regression': async (params) => {
      const [id, apk] = [requiredText.parse(params.id), apkPath.parse(params.apk)];
      return runAlone(id, () => runAndroidRegression(services, id, apk));
    },
  };
}

/** Zod's own message is JSON. People read this one in the app and on the command line. */
function describeInvalidInput({ issues }: ZodError) {
  return issues
    .map(({ code, path, message }) => (code === 'custom' || !path.length ? message : `${path.join('.')}: ${message}`))
    .join('. ');
}

type HandlersFor<Prefix extends string> = Pick<Handlers, Extract<RpcMethod, `${Prefix}.${string}`>>;

function createAppHandlers({
  store,
  harnesses,
  sessions,
}: RpcServices): HandlersFor<'app' | 'harness' | 'storage' | 'settings'> {
  return {
    'app.bootstrap': () => ({
      version: ENGINE_VERSION,
      projects: store.listProjects(),
      sessions: store.listSessions().map((session) => store.summarize(session)),
      settings: store.settings,
      storageBytes: store.measureRecordingBytes(),
      ...(sessions.android.enabled ? { androidEnabled: true } : {}),
    }),
    'harness.list': ({ refresh }) => {
      if (refresh) harnesses.reset();
      return harnesses.detect();
    },
    'storage.stats': () => ({
      recordingsDir: store.settings.recordingsDir,
      bytes: store.measureRecordingBytes(),
    }),
    'settings.update': ({ patch }) => {
      const settings: Settings = { ...store.settings, ...settingsPatchSchema.parse(patch) };
      mkdirSync(settings.recordingsDir, { recursive: true });
      store.saveSettings(settings);
      if (patch.harnessPaths) harnesses.reset();
      return settings;
    },
  };
}

function createProjectHandlers({ store }: RpcServices): HandlersFor<'project'> {
  return {
    'project.create': (params) =>
      store.saveProject({
        ...projectSchema.parse(params),
        kind: 'project',
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        signIns: [],
      }),
    'project.update': ({ id, patch }) => {
      const changes = projectSchema.partial().parse(patch);
      return store.updateProject(id, (before) => {
        if (isElectronAddress(before.url) && changes.url) throw Error('The place of a desktop app cannot be changed.');
        if (isAndroidAddress(before.url) && changes.url)
          throw Error('The app of an Android project cannot be changed.');
        const project = { ...before, ...changes };
        if (new URL(project.url).origin === new URL(before.url).origin) return project;
        // Sign-ins only work on the address where they were saved.
        for (const user of before.signIns) store.removeSignIn(user.id);
        return { ...project, signIns: [] };
      });
    },
    'project.bugs': ({ projectId }) => {
      const sessions = store.listProjectSessions(requiredText.parse(projectId));
      return listProjectBugs(sessions, (sessionId) => store.list('findings', sessionId));
    },
    'project.remove': ({ id }) => {
      store.removeProject(id);
      return null;
    },
  };
}

function createSignInHandlers({ store, signIns }: RpcServices): HandlersFor<'signIn'> {
  return {
    'signIn.open': async ({ target, name }) => {
      const checkedTarget = sessionTargetSchema.parse(target);
      const userName = userNameSchema.optional().parse(name);
      // Before the project exists: a refused address must not leave an empty one behind.
      const address = resolveTargetUrl(store, checkedTarget);
      if (isElectronAddress(address))
        throw Error('Saved users are for web apps. Testers of a desktop app start signed out.');
      await assertUrlInScope(address, store.settings.localOnly);
      const project = findOrCreateProject(store, checkedTarget);
      await signIns.openWindow(project, userName);
      return project;
    },
    'signIn.closed': async () => {
      await signIns.windowClosed();
      return null;
    },
    'signIn.save': () => signIns.saveFromWindow(),
    'signIn.cancel': async () => {
      await signIns.cancel();
      return null;
    },
    'signIn.remove': ({ projectId, userId }) => signIns.remove(projectId, userId),
  };
}

function createSessionHandlers({ store, sessions }: RpcServices): HandlersFor<'session'> {
  return {
    'session.plan': (input) => sessions.plan(launchInputSchema.parse(input)),
    'session.launch': (input) => sessions.launch(launchInputSchema.parse(input)),
    'session.get': ({ id }) => store.sessionDetail(id),
    'session.frames': ({ id, testerId }) => {
      const frames = store
        .list('frames', id)
        .filter((frame) => frame.testerId === testerId)
        .map(({ t, offset, length }) => ({ t, offset, length }));
      return { file: frames.length ? testerId + '.mjpeg' : null, frames };
    },
    'session.rename': ({ id, name }) => store.summarize(sessions.renameSession(id, sessionNameSchema.parse(name))),
    'session.remove': ({ id }) => {
      store.removeSession(id);
      return null;
    },
    'session.pause': async ({ id, testerId }) => {
      await Promise.all(sessions.selectRuns(id, testerId).map((run) => run.pause()));
      return null;
    },
    'session.resume': async ({ id, testerId }) => {
      await Promise.all(sessions.selectRuns(id, testerId).map((run) => run.resume()));
      return null;
    },
    'session.stop': async ({ id, testerId }) => {
      await Promise.all(sessions.selectRuns(id, testerId).map((run) => run.stop('user-stopped')));
      return null;
    },
    'session.steer': ({ id, testerId, text }) => {
      const [run] = sessions.selectRuns(requiredText.parse(id), requiredText.parse(testerId));
      if (!run) throw Error('Tester not active in this engine');
      return run.steer(requiredText.parse(text));
    },
  };
}

function createFindingHandlers(services: RpcServices): HandlersFor<'finding'> {
  const { dataDir, store, sessions, verifications } = services;
  return {
    'finding.triage': ({ id, triage }) => triageFinding(store, sessions, id, triageSchema.parse(triage)),
    'finding.verify': async ({ id, url, values }) => {
      if (url !== undefined) await assertOtherTarget(services, id, replayUrlSchema.parse(url));
      const maskedValues = maskedValuesSchema.parse(values ?? []);
      return verifyFindingAgain(store, verifications, { findingId: id, otherUrl: url, maskedValues });
    },
    'finding.export': ({ ids, format }) => {
      const findings = ids.map((id) => store.get('findings', id));
      return { text: exportFindings(findings, format, (sessionId) => store.get('sessions', sessionId)) };
    },
    'finding.openSource': async ({ id }) => {
      await openFindingSource(store, id);
      return null;
    },
    'finding.agentPrompt': ({ ids }) => {
      if (!ids.length) throw Error('Select at least one bug to send.');
      const findings = ids.map((id) => store.get('findings', id));
      return { text: buildFixPrompt(findings, store.get('sessions', findings[0]!.sessionId)) };
    },
    'finding.send': ({ ids, agent, prompt }) =>
      sendFindingToAgent(store, dataDir, { findingIds: ids, agentId: agent, prompt: requiredText.parse(prompt) }),
  };
}

/** A bug of a site says nothing about a desktop app, and the other way round. */
async function assertOtherTarget({ store }: RpcServices, findingId: string, url: string) {
  const { targetUrl } = store.get('sessions', store.get('findings', findingId).sessionId);
  if (isElectronAddress(targetUrl) !== isElectronAddress(url))
    throw Error('Replay the bug on the same kind of app: a web address, or a desktop app.');
  await assertTargetReachable(url, store.settings.localOnly);
}
