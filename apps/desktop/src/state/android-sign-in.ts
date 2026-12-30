import type { Project } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import { type AndroidUser, androidAppProblem, splitPorts } from '../lib/android.ts';
import { androidForm, editAndroidForm } from './android-form.ts';
import { form } from './form.ts';
import { rememberProject } from './sign-in.ts';
import { createStore } from './store.ts';

export interface AndroidSignInState {
  /** The emulator window in which the user signs in. While it saves, there is none to see. */
  window: 'closed' | 'opening' | 'open' | 'saving';
  /** Who signs in there. Empty = a user without a name yet. */
  userName: string;
  error: string;
}

export const androidSignIn = createStore<AndroidSignInState>({ window: 'closed', userName: '', error: '' });

/** Opens the emulator with the chosen APK, for a new user or to renew the one with this name. */
export async function openAndroidSignIn(userName: string): Promise<void> {
  const values = androidForm.get();
  const problem = androidAppProblem(values);
  if (problem) {
    form.set({ problem });
    return;
  }
  form.set({ problem: null });
  androidSignIn.set({ window: 'opening', userName, error: '' });
  try {
    const localPorts = splitPorts(values.localPorts).map(Number);
    const project = await client().call('android.signIn.open', {
      apk: values.apk.trim(),
      ...(localPorts.length ? { localPorts } : {}),
      ...(values.hasInternet ? { hasInternet: true } : {}),
      ...(userName ? { name: userName } : {}),
    });
    rememberProject(project);
    androidSignIn.set({ window: 'open' });
    await client().call('android.signIn.closed', {});
    androidSignIn.set({ window: 'closed' });
  } catch (failure) {
    androidSignIn.set({ window: 'closed', error: messageOf(failure) });
  }
}

export async function saveAndroidSignIn(accountText: string): Promise<void> {
  androidSignIn.set({ window: 'saving', error: '' });
  try {
    const text = accountText.trim();
    const project = await client().call('android.signIn.save', text ? { accountText: text } : {});
    rememberProject(project);
    selectNewest(project);
    androidSignIn.set({ window: 'closed' });
  } catch (failure) {
    // The emulator opens again when there is something left to do in it.
    androidSignIn.set(({ window }) => ({ window: window === 'closed' ? 'closed' : 'open', error: messageOf(failure) }));
  }
}

function selectNewest(project: Project): void {
  const saved = project.signIns.toSorted((a, b) => b.savedAt - a.savedAt)[0];
  if (saved) testAs(saved);
}

/** What the app reaches belongs to the user: it would not find its server otherwise. */
export function testAs(user: AndroidUser['user'] | null): void {
  if (!user) editAndroidForm({ signInId: null });
  else {
    const { localPorts = [], hasInternet = false } = user.android ?? {};
    editAndroidForm({ signInId: user.id, localPorts: localPorts.join(', '), hasInternet });
  }
}

export const cancelAndroidSignIn = (): Promise<void> => run(() => client().call('android.signIn.cancel', {}));

export const removeAndroidUser = ({ projectId, user }: AndroidUser): Promise<void> =>
  run(async () => {
    rememberProject(await client().call('signIn.remove', { projectId, userId: user.id }));
    if (androidForm.get().signInId === user.id) testAs(null);
  });

async function run(action: () => Promise<unknown>): Promise<void> {
  androidSignIn.set({ error: '' });
  try {
    await action();
  } catch (failure) {
    androidSignIn.set({ error: messageOf(failure) });
  }
}
