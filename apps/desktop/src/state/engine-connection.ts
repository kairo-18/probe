import { client, messageOf, type ProbeClient, setClient } from '../api/client.ts';
import { bridge } from '../bridge.ts';
import { followAppUpdates } from './app-update.ts';
import { data } from './data-store.ts';
import { receiveMessage } from './incoming-messages.ts';
import { openFinding, openFirstSession, openRecordingLink, openSession, showView } from './navigation.ts';
import { loadProjectOverview } from './project-overview.ts';
import { loadSessionDetail } from './session-details.ts';
import { ui } from './ui.ts';

export function connectClient(probeClient: ProbeClient): void {
  setClient(probeClient);
  probeClient.connect({
    message: receiveMessage,
    status: (status) => {
      if (status === 'open') void loadEverything();
      else data.set({ connected: false });
    },
  });
}

/** Runs after every connect: messages may have been missed in between. */
async function loadEverything(): Promise<void> {
  try {
    const {
      projects,
      sessions,
      settings,
      storageBytes,
      androidEnabled = false,
    } = await client().call('app.bootstrap', {});
    const { sessionId } = ui.get();
    data.set((state) => ({
      phase: 'ready',
      connected: true,
      problem: '',
      projects,
      sessions,
      settings,
      storageBytes,
      androidEnabled,
      details: keepOnly(state.details, sessionId),
    }));
    if (sessionId && sessions.some((session) => session.id === sessionId)) void loadSessionDetail(sessionId, true);
    else openFirstSession();
    for (const project of projects) void loadProjectOverview(project.id);
    if (data.get().harnessState !== 'ready') void loadHarnesses();
    runWaitingAction();
  } catch (error) {
    data.set((state) =>
      state.phase === 'ready' ? { connected: false } : { phase: 'failed', problem: messageOf(error) },
    );
  }
}

const keepOnly = <T>(entries: Record<string, T>, key: string | null): Record<string, T> =>
  key && entries[key] ? { [key]: entries[key] } : {};

export async function loadHarnesses(detectAgain = false): Promise<void> {
  data.set({ harnessState: 'loading' });
  try {
    const { harnesses, fixAgents } = await client().call('harness.list', detectAgain ? { refresh: true } : {});
    data.set({ harnesses, fixAgents, harnessState: 'ready', harnessProblem: '' });
  } catch (error) {
    data.set({ harnessState: 'failed', harnessProblem: messageOf(error) });
  }
}

// ---------- links and notifications from the desktop shell ----------

/** The shell can hand over a link or a notification click before the engine has answered: keep it until then. */
let waitingAction: (() => void) | null = null;

function runWhenReady(action: () => void): void {
  if (data.get().phase === 'ready') action();
  else waitingAction = action;
}

function runWaitingAction(): void {
  const action = waitingAction;
  waitingAction = null;
  action?.();
}

export function connectDesktopShell(): void {
  bridge?.onOpenFinding((findingId) => runWhenReady(() => void openFinding(findingId)));
  bridge?.onOpenSession((sessionId) => runWhenReady(() => openSession(sessionId)));
  bridge?.onDeepLink((url) => runWhenReady(() => void openRecordingLink(url)));
  bridge?.onShowUpdates(() => runWhenReady(() => showView('settings', { settingsTab: 'updates' })));
  followAppUpdates();
}
