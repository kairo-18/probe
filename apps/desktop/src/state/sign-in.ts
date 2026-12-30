import type { Project } from '@probe/contract';
import { client, messageOf } from '../api/client.ts';
import { targetError } from '../lib/plan.ts';
import { data } from './data-store.ts';
import { effectiveTargetMode, form, selectedProject, toSessionTarget } from './form.ts';
import { createStore } from './store.ts';

export interface SignInState {
  /** The browser window in which the user signs in. */
  window: 'closed' | 'opening' | 'open' | 'saving';
  /** Who signs in there. Empty = a user without a name yet. */
  userName: string;
  error: string;
}

export const signIn = createStore<SignInState>({ window: 'closed', userName: '', error: '' });

/** Opens the window on the chosen target, for a new user or to renew the one with this name. */
export async function openSignInWindow(userName: string): Promise<void> {
  const { projects } = data.get();
  const formState = { ...form.get(), mode: effectiveTargetMode(form.get(), projects) };
  const error = targetError(formState, !!selectedProject(formState, projects));
  if (error) {
    signIn.set({ error: '' });
    form.set({ problem: { field: 'target', message: error } });
    return;
  }
  signIn.set({ window: 'opening', userName, error: '' });
  try {
    if (formState.mode === 'create') await createChosenProject();
    await client().call('signIn.open', {
      target: toSessionTarget(form.get(), data.get().projects),
      name: userName || undefined,
    });
    signIn.set({ window: 'open' });
    await client().call('signIn.closed', {});
    signIn.set({ window: 'closed' });
  } catch (failure) {
    signIn.set({ window: 'closed', error: messageOf(failure) });
  }
}

/** The project exists before its window opens: trying again must not create it twice. */
async function createChosenProject(): Promise<void> {
  const { newName, newPath, newStartCommand, url } = form.get();
  const project = await client().call('project.create', {
    name: newName.trim(),
    path: newPath.trim() || null,
    startCommand: newStartCommand.trim() || null,
    url: url.trim().replace(/\/$/, ''),
  });
  rememberProject(project);
  form.set({ mode: 'project', projectId: project.id, newName: '', newPath: '' });
}

export async function saveSignIn(): Promise<void> {
  signIn.set({ window: 'saving', error: '' });
  try {
    const project = await client().call('signIn.save', {});
    rememberProject(project);
    const saved = project.signIns.toSorted((a, b) => b.savedAt - a.savedAt)[0];
    form.set(({ unusedUserIds, problem }) => ({
      unusedUserIds: unusedUserIds.filter((id) => id !== saved?.id),
      problem: problem?.field === 'signIn' ? null : problem,
    }));
    signIn.set({ window: 'closed' });
  } catch (failure) {
    // The window stays open while there is something left to do in it.
    signIn.set((state) => ({ window: state.window === 'closed' ? 'closed' : 'open', error: messageOf(failure) }));
  }
}

export const cancelSignIn = (): Promise<void> => run(() => client().call('signIn.cancel', {}));

export const removeSignIn = (projectId: string, userId: string): Promise<void> =>
  run(async () => rememberProject(await client().call('signIn.remove', { projectId, userId })));

async function run(action: () => Promise<unknown>): Promise<void> {
  signIn.set({ error: '' });
  try {
    await action();
  } catch (failure) {
    signIn.set({ error: messageOf(failure) });
  }
}

/** The engine also pushes the projects, but possibly after its answer. */
export function rememberProject(project: Project): void {
  data.set(({ projects }) => ({
    projects: projects.some(({ id }) => id === project.id)
      ? projects.map((known) => (known.id === project.id ? project : known))
      : [project, ...projects],
  }));
}
