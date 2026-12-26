import type { Tester } from '@probe/contract';
import { client } from '../api/client.ts';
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

export function stopTester(tester: Tester): void {
  const session = currentSession();
  if (!session) return;
  client().call('session.stop', { id: session.id, testerId: tester.id }).catch(showError);
}

export function stopAll(): void {
  const session = currentSession();
  if (!session) return;
  const reviewFindings = () => {
    if (ui.get().sessionId === session.id) showView('findings');
    else selectSession(session.id, 'findings');
  };
  client()
    .call('session.stop', { id: session.id })
    .then(
      () =>
        showToast('Session stopped. The recording is saved on this computer.', {
          label: 'Review findings',
          run: reviewFindings,
        }),
      showError,
    );
}

/** Sends the text in the message field to the selected tester. It stays in the field when that fails. */
export async function sendSteerText(): Promise<void> {
  const session = currentSession();
  const tester = currentTester();
  const text = ui.get().steerText.trim();
  if (!session || !tester || !text) return;
  ui.set({ steerText: '', timelineFilter: 'all' });
  try {
    const note = await client().call('session.steer', { id: session.id, testerId: tester.id, text });
    receiveMessage({ type: 'steer', sessionId: session.id, note });
    showToast(tester.name + ' will take this into account after the current step.');
  } catch (error) {
    ui.set((state) => ({ steerText: state.steerText || text }));
    showError(error);
  }
}
