import type { Tester } from '@probe/contract';
import { client } from '../api/client.ts';
import { canRun } from '../lib/format.ts';
import { isActive, isRunning } from '../lib/select.ts';
import { showError } from './data-store.ts';
import { receiveMessage } from './incoming-messages.ts';
import { selectSession, showView } from './navigation.ts';
import { currentSession, currentTester } from './selection.ts';
import { showToast, ui } from './ui.ts';

export function togglePauseAll(): void {
  const session = currentSession();
  if (!session || !isActive(session)) return;
  client()
    .call(isRunning(session) ? 'session.pause' : 'session.resume', { id: session.id })
    .catch(showError);
}

export function toggleTester(tester: Tester): void {
  const session = currentSession();
  if (!session) return;
  client()
    .call(tester.status === 'paused' ? 'session.resume' : 'session.pause', { id: session.id, testerId: tester.id })
    .catch(showError);
}

/** Stopping cannot be undone, so it asks first. */
export function askToStop(tester?: Tester): void {
  const session = currentSession();
  if (!session || !isActive(session)) return;
  ui.set({ dialog: { mode: 'stop', sessionId: session.id, ...(tester ? { testerId: tester.id } : {}) } });
}

export function stopTester(sessionId: string, testerId: string): void {
  client().call('session.stop', { id: sessionId, testerId }).catch(showError);
}

export function stopAll(sessionId: string): void {
  const reviewFindings = () => {
    if (ui.get().sessionId === sessionId) showView('findings');
    else selectSession(sessionId, 'findings');
  };
  client()
    .call('session.stop', { id: sessionId })
    .then(
      () =>
        showToast('Session stopped. The recording is saved on this computer.', {
          label: 'Review findings',
          run: reviewFindings,
        }),
      showError,
    );
}

/** Sends the text in the message field to the selected tester, or to all. It stays in the field when that fails. */
export async function sendSteerText(): Promise<void> {
  const session = currentSession();
  const tester = currentTester();
  const { steerText, steerAll } = ui.get();
  const text = steerText.trim();
  if (!session || !tester || !text) return;
  const running = session.testers.filter(canRun);
  const isForAll = steerAll && running.length > 1;
  const receivers = isForAll ? running : [tester];
  ui.set({ steerText: '', timelineFilter: 'all' });
  try {
    await Promise.all(
      receivers.map(async ({ id: testerId }) => {
        const note = await client().call('session.steer', { id: session.id, testerId, text });
        receiveMessage({ type: 'steer', sessionId: session.id, note });
      }),
    );
    const names = isForAll ? 'All testers' : tester.name;
    showToast(names + ' will take this into account after the current step.');
  } catch (error) {
    ui.set((state) => ({ steerText: state.steerText || text }));
    showError(error);
  }
}
