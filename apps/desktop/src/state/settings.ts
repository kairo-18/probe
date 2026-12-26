import type { Settings } from '@probe/contract';
import { client } from '../api/client.ts';
import { data, showError } from './data-store.ts';

/** Shows the change at once, and takes it back if the engine refuses. */
export function updateSettings(patch: Partial<Settings>): void {
  const before = data.get().settings;
  data.set({ settings: { ...before, ...patch } });
  client()
    .call('settings.update', { patch })
    .then(
      (settings) => data.set({ settings }),
      (error) => {
        data.set({ settings: before });
        showError(error);
      },
    );
}

export const switchTheme = (): void =>
  updateSettings({ theme: data.get().settings.theme === 'dark' ? 'light' : 'dark' });
