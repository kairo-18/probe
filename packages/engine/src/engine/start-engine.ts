import type { OpenAndroidDevice } from '../android/device.ts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Settings } from '@probe/contract';
import { removeAbandonedProfiles } from '../browser/temporary-profile.ts';
import { VisibleBrowser } from '../browser/visible-browser.ts';
import { SharedBrowser } from '../browser/shared-browser.ts';
import { VerificationQueue } from '../findings/verification-queue.ts';
import type { HarnessAdapter } from '../harness/harness-adapter.ts';
import { HarnessRegistry } from '../harness/harness-registry.ts';
import { startHttpServer } from '../server/http-server.ts';
import { LiveClients } from '../server/live-clients.ts';
import { ProjectServers } from '../projects/project-servers.ts';
import { SessionManager } from '../sessions/session-manager.ts';
import { Store } from '../storage/store.ts';
import { createKeychainKeyReader } from '../sign-in/encryption-key.ts';
import { SavedSignIns, type SavedSignInsOptions } from '../sign-in/saved-sign-ins.ts';
import { createRpc } from './rpc-handlers.ts';

export interface EngineOptions {
  dataDir: string;
  openAndroidDevice?: OpenAndroidDevice;
  port?: number;
  /** Clients authenticate with this. Random when left out. */
  token?: string;
  /** Replaces the installed harnesses, for tests. */
  harnesses?: HarnessAdapter[];
  verifyReplays?: Settings['verifyReplays'];
  /** Replaces the Keychain and the visible window of saved sign-ins, for tests. */
  signIn?: Pick<SavedSignInsOptions, 'readKey' | 'openVisibleBrowser'>;
}

export function defaultDataDir() {
  const folder = process.env.PROBE_ANDROID === '1' ? 'Probe Android Preview' : 'Probe';
  return process.env.PROBE_DATA_DIR || join(homedir(), 'Library/Application Support', folder);
}

/** Creates the engine's parts, connects them and starts serving. */
export async function startEngine(options: EngineOptions) {
  const { dataDir, verifyReplays } = options;
  const token = options.token || crypto.randomUUID();
  const shutdown = new AbortController();

  removeAbandonedProfiles();
  const liveClients = new LiveClients();
  const store = new Store(dataDir, (message) => liveClients.broadcast(message));
  const browser = new SharedBrowser();
  const harnesses = new HarnessRegistry(() => store.settings.harnessPaths, shutdown.signal, options.harnesses);

  const projectServers = new ProjectServers(
    shutdown.signal,
    (projectId) =>
      sessions.usesProject(projectId) || verifications.usesProject(projectId) || signIns.usesProject(projectId),
  );
  const getBrowser = () => browser.get();
  const signIns = createSignIns(options, { store, projectServers, shutdown: shutdown.signal, getBrowser });
  const verifications = new VerificationQueue({
    store,
    projectServers,
    signIns,
    shutdown: shutdown.signal,
    getBrowser,
    isSessionActive: (sessionId) => sessions.isActive(sessionId),
  });
  const sessions = new SessionManager({
    openAndroidDevice: options.openAndroidDevice,
    store,
    harnesses,
    projectServers,
    signIns,
    shutdown: shutdown.signal,
    verifyReplays,
    getEngineUrl: () => server.url,
    getBrowser,
    publishFrame: (testerId, jpeg) => liveClients.sendFrame(testerId, jpeg),
    publishAction: (sessionId, action) => liveClients.broadcast({ type: 'action', sessionId, action }),
    verifyFinding: (finding, actions) => verifications.verify({ finding, actions }),
  });

  const rpc = createRpc({ shutdown: shutdown.signal, dataDir, store, harnesses, sessions, signIns, verifications });
  const server = await startHttpServer({
    port: options.port ?? 0,
    token,
    store,
    sessions,
    liveClients,
    callRpc: rpc,
  });

  /** Stops accepting work, ends what runs, and closes the database last. */
  async function close() {
    if (shutdown.signal.aborted) return;
    shutdown.abort();
    liveClients.close();
    server.close();
    await Promise.all([sessions.stopAll(), signIns.cancel()]);
    await browser.close();
    await Promise.all([verifications.settled(), sessions.startsSettled(), harnesses.settled()]);
    await projectServers.stopAll();
    store.close();
  }

  return { url: server.url, token, rpc, close };
}

type SignInServices = Omit<SavedSignInsOptions, 'readKey' | 'openVisibleBrowser'>;

function createSignIns({ dataDir, signIn }: EngineOptions, services: SignInServices) {
  const access = signIn ?? {
    readKey: createKeychainKeyReader(dataDir),
    openVisibleBrowser: (url: string, signal: AbortSignal) => VisibleBrowser.open(url, signal),
  };
  return new SavedSignIns({ ...services, ...access });
}

export type Engine = Awaited<ReturnType<typeof startEngine>>;
