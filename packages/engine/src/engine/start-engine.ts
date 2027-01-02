import type { OpenAndroidDevice, OpenSignInDevice } from '../android/device.ts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import type { Settings } from '@probe/contract';
import { removeAbandonedProfiles } from '../browser/temporary-profile.ts';
import { VisibleBrowser } from '../browser/visible-browser.ts';
import { type OpenTarget, openTab } from '../browser/browser-tab.ts';
import { SharedBrowser } from '../browser/shared-browser.ts';
import { isElectronAddress } from '../shared/electron-address.ts';
import { ElectronApps } from '../electron/electron-apps.ts';
import { removeAbandonedAppFolders } from '../electron/app-folders.ts';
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
  openSignInDevice?: OpenSignInDevice;
  port?: number;
  /** Clients authenticate with this. Random when left out. */
  token?: string;
  /** Replaces the installed harnesses, for tests. */
  harnesses?: HarnessAdapter[];
  verifyReplays?: Settings['verifyReplays'];
  /** Replaces the browser of sites under test, for tests. */
  launchBrowser?: () => Promise<Browser>;
  /** Replaces the Keychain and the visible window of saved sign-ins, for tests. */
  signIn?: Pick<SavedSignInsOptions, 'readKey' | 'openVisibleBrowser'>;
}

export function defaultDataDir() {
  if (process.env.PROBE_DATA_DIR) return process.env.PROBE_DATA_DIR;
  const folder = process.env.PROBE_ANDROID === '1' ? 'Probe Android Preview' : 'Probe';
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    return join(base, folder);
  }
  if (process.platform === 'darwin') return join(homedir(), 'Library/Application Support', folder);
  const xdgBase = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  return join(xdgBase, folder);
}

/** Creates the engine's parts, connects them and starts serving. */
export async function startEngine(options: EngineOptions) {
  const { dataDir, verifyReplays, openAndroidDevice, openSignInDevice } = options;
  const readSignInKey = options.signIn?.readKey ?? createKeychainKeyReader(dataDir);
  const token = options.token || crypto.randomUUID();
  const shutdown = new AbortController();

  removeAbandonedProfiles();
  const liveClients = new LiveClients();
  const store = new Store(dataDir, (message) => liveClients.broadcast(message));
  const targets = createTargets(options.launchBrowser);
  const harnesses = new HarnessRegistry(() => store.settings.harnessPaths, shutdown.signal, options.harnesses);

  const projectServers = new ProjectServers(
    shutdown.signal,
    (projectId) =>
      sessions.usesProject(projectId) || verifications.usesProject(projectId) || signIns.usesProject(projectId),
  );
  const services = { store, projectServers, shutdown: shutdown.signal };
  const signIns = createSignIns(options, { ...services, getBrowser: targets.getBrowser, readKey: readSignInKey });
  const verifications = new VerificationQueue({
    ...services,
    signIns,
    openTarget: targets.openTarget,
    isSessionActive: (sessionId) => sessions.isActive(sessionId),
    readActiveSignInTokens: (sessionId) => sessions.readActiveSignInTokens(sessionId),
  });
  const sessions = new SessionManager({
    ...services,
    openAndroidDevice,
    openSignInDevice,
    readSignInKey,
    harnesses,
    signIns,
    verifyReplays,
    getEngineUrl: () => server.url,
    openTarget: targets.openTarget,
    publishFrame: (testerId, jpeg) => liveClients.sendFrame(testerId, jpeg),
    publishAction: (sessionId, action) => liveClients.broadcast({ type: 'action', sessionId, action }),
    verifyFinding: (report) => verifications.verify(report),
  });

  const rpc = createRpc({ shutdown: shutdown.signal, dataDir, store, harnesses, sessions, signIns, verifications });
  const server = await startHttpServer({ port: options.port ?? 0, token, store, sessions, liveClients, callRpc: rpc });
  const parts: ShutdownParts = {
    shutdown,
    liveClients,
    server,
    sessions,
    signIns,
    targets,
    verifications,
    harnesses,
    projectServers,
    store,
  };
  let closing: Promise<void> | undefined;
  return { url: server.url, token, rpc, close: () => (closing ??= shutdownEngine(parts)) };
}

interface ShutdownParts {
  shutdown: AbortController;
  liveClients: LiveClients;
  server: { close: () => void };
  sessions: SessionManager;
  signIns: SavedSignIns;
  targets: ReturnType<typeof createTargets>;
  verifications: VerificationQueue;
  harnesses: HarnessRegistry;
  projectServers: ProjectServers;
  store: Store;
}

/** Stops accepting work, ends what runs, and closes the database last. */
async function shutdownEngine(parts: ShutdownParts) {
  parts.shutdown.abort();
  parts.liveClients.close();
  parts.server.close();
  await Promise.all([parts.sessions.stopAll(), parts.signIns.cancel()]);
  await parts.targets.closeBrowser();
  await Promise.all([parts.verifications.settled(), parts.sessions.startsSettled(), parts.harnesses.settled()]);
  await parts.targets.closeApps();
  await parts.projectServers.stopAll();
  parts.store.close();
}

/** Sites open in one shared browser, desktop apps in processes of their own. */
function createTargets(launchBrowser?: EngineOptions['launchBrowser']) {
  const browser = new SharedBrowser(launchBrowser);
  const electronApps = new ElectronApps();
  const cleanedUp = removeAbandonedAppFolders().catch((error) => console.error(error));
  const openTarget: OpenTarget = async (options) =>
    isElectronAddress(options.targetUrl) ? electronApps.open(options) : openTab(await browser.get(), options);
  return {
    getBrowser: () => browser.get(),
    openTarget,
    closeBrowser: () => browser.close(),
    closeApps: () => Promise.all([electronApps.close(), cleanedUp]),
  };
}

type SignInServices = Omit<SavedSignInsOptions, 'openVisibleBrowser'>;

function createSignIns({ signIn }: EngineOptions, services: SignInServices) {
  const openVisibleBrowser =
    signIn?.openVisibleBrowser ?? ((url: string, signal: AbortSignal) => VisibleBrowser.open(url, signal));
  return new SavedSignIns({ ...services, openVisibleBrowser });
}

export type Engine = Awaited<ReturnType<typeof startEngine>>;
