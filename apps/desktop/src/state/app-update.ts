import { type AppUpdate, bridge } from '../bridge.ts';
import { isActive } from '../lib/select.ts';
import { data, showError } from './data-store.ts';
import { createStore } from './store.ts';
import { isSidebarOpen, showToast, ui } from './ui.ts';

/** What the desktop shell last said about new versions of Probe. */
export const appUpdate = createStore<AppUpdate>({
  version: '',
  status: 'unsupported',
  newVersion: null,
  percent: 0,
  hasChecked: false,
  problem: '',
});

export function followAppUpdates(): void {
  if (!bridge) return;
  bridge.onUpdate(showUpdate);
  bridge.update().then(showUpdate, showError);
}

function showUpdate(update: AppUpdate): void {
  const wasReady = appUpdate.get().status === 'ready';
  appUpdate.set(update);
  const isNewlyReady = update.status === 'ready' && !wasReady;
  // The sidebar offers the restart, but it may be closed.
  if (isNewlyReady && !isSidebarOpen(ui.get()))
    showToast(`Probe ${update.newVersion} is ready to install.`, { label: 'Restart to update', run: requestRestart });
}

export const checkForUpdate = (): void => bridge?.checkForUpdate();
export const restartToUpdate = (): void => bridge?.restartToUpdate();

/** Restarting stops running testers, so the user is asked first when there are any. */
export function requestRestart(): void {
  if (data.get().sessions.some(isActive)) ui.set({ dialog: { mode: 'restart' } });
  else restartToUpdate();
}
