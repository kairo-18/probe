import type { Settings } from '@probe/contract';
import { client } from '../api/client.ts';
import { data, showError } from './data-store.ts';

let settingsUpdateSeq = 0;

/** Shows the change at once, and takes it back if the engine refuses. */
export function updateSettings(patch: Partial<Settings>): void {
  const seq = ++settingsUpdateSeq;
  const before = data.get().settings;
  data.set({ settings: { ...before, ...patch } });
  client()
    .call('settings.update', { patch })
    .then(
      (settings) => {
        if (seq === settingsUpdateSeq) data.set({ settings });
      },
      (error) => {
        if (seq === settingsUpdateSeq) data.set({ settings: before });
        showError(error);
      },
    );
}

export const switchTheme = (): void =>
  updateSettings({ theme: data.get().settings.theme === 'dark' ? 'light' : 'dark' });
