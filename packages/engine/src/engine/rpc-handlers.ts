import { mkdirSync } from 'node:fs';
import type { RpcMethod, RpcParams, RpcResult, Settings } from '@probe/contract';
import { buildFixPrompt, exportFindings } from '../findings/export-findings.ts';
import { sendFindingToAgent, triageFinding, verifyFindingAgain } from './finding-actions.ts';
import type { VerificationQueue } from '../findings/verification-queue.ts';
import type { HarnessRegistry } from '../harness/harness-registry.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';
import type { CallRpc } from '../server/http-server.ts';
import type { SessionManager } from '../sessions/session-manager.ts';
import type { Store } from '../storage/store.ts';
import {
  launchInputSchema,
  maskedValuesSchema,
  projectSchema,
  requiredText,
  settingsPatchSchema,
  targetUrlSchema,
  triageSchema,
} from './input-schemas.ts';

const ENGINE_VERSION = '0.1.0';

type Handlers = { [M in RpcMethod]: (params: RpcParams<M>) => RpcResult<M> | Promise<RpcResult<M>> };

export interface RpcServices {
  dataDir: string;
  store: Store;
  harnesses: HarnessRegistry;
  sessions: SessionManager;
  verifications: VerificationQueue;
}

/** Returns the function behind every call of the UI and the CLI. */
export function createRpc(services: RpcServices): CallRpc {
  const handlers: Handlers = {
    ...createAppHandlers(services),
    ...createProjectHandlers(services),
    ...createSessionHandlers(services),
    ...createFindingHandlers(services),
  };
  return async (method, params) => {
    if (!Object.hasOwn(handlers, method)) throw Error('Unknown method');
    return handlers[method](params);
  };
}

type HandlersFor<Prefix extends string> = Pick<Handlers, Extract<RpcMethod, `${Prefix}.${string}`>>;

function createAppHandlers({ store, harnesses }: RpcServices): HandlersFor<'app' | 'harness' | 'storage' | 'settings'> {
  return {
    'app.bootstrap': () => ({
      version: ENGINE_VERSION,
      projects: store.listProjects(),
      sessions: store.listSessions().map((session) => store.summarize(session)),
      settings: store.settings,
      storageBytes: store.measureRecordingBytes(),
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
      }),
    'project.update': ({ id, patch }) =>
      store.saveProject({ ...store.get('projects', id), ...projectSchema.partial().parse(patch) }),
    'project.remove': ({ id }) => {
      store.removeProject(id);
      return null;
    },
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
      const [run] = sessions.selectRuns(id, requiredText.parse(testerId));
      return run!.steer(requiredText.parse(text));
    },
  };
}

function createFindingHandlers(services: RpcServices): HandlersFor<'finding'> {
  const { dataDir, store, sessions, verifications } = services;
  return {
    'finding.triage': ({ id, triage }) => triageFinding(store, sessions, id, triageSchema.parse(triage)),
    'finding.verify': async ({ id, url, values }) => {
      if (url !== undefined) await assertUrlInScope(targetUrlSchema.parse(url), store.settings.localOnly);
      const maskedValues = maskedValuesSchema.parse(values ?? []);
      return verifyFindingAgain(store, verifications, { findingId: id, otherUrl: url, maskedValues });
    },
    'finding.export': ({ ids, format }) => {
      const findings = ids.map((id) => store.get('findings', id));
      return { text: exportFindings(findings, format, (sessionId) => store.get('sessions', sessionId)) };
    },
    'finding.agentPrompt': ({ id }) => {
      const finding = store.get('findings', id);
      return { text: buildFixPrompt(finding, store.get('sessions', finding.sessionId)) };
    },
    'finding.send': ({ id, agent, prompt }) =>
      sendFindingToAgent(store, dataDir, { findingId: id, agentId: agent, prompt: requiredText.parse(prompt) }),
  };
}
