import type { Project, SessionTarget } from '@probe/contract';
import { findUser } from '../shared/sign-in-users.ts';
import type { Store } from '../storage/store.ts';

export function resolveTargetUrl(store: Store, target: SessionTarget) {
  const url = target.mode === 'project' ? store.get('projects', target.projectId).url : target.url;
  if (url.startsWith('android:')) throw Error('Choose an APK to run this Android app.');
  return url;
}

/** Sessions on a bare URL are grouped under one hidden project per site. */
export function findOrCreateProject(store: Store, target: SessionTarget, userNames: string[] = []): Project {
  if (target.mode === 'project') return store.get('projects', target.projectId);

  const base = { id: crypto.randomUUID(), createdAt: Date.now(), url: target.url, signIns: [] };
  if (target.mode === 'create') {
    const { name, path, startCommand } = target;
    return store.saveProject({
      ...base,
      kind: 'project',
      name,
      path: path || null,
      startCommand: startCommand || null,
    });
  }
  return (
    findProjectOfSite(store, target.url, userNames) ??
    store.saveProject({ ...base, kind: 'url', name: new URL(target.url).host, path: null, startCommand: null })
  );
}

/** The command line knows only the address: users saved for a project on it serve as well. */
function findProjectOfSite(store: Store, url: string, userNames: string[]) {
  const { origin } = new URL(url);
  const candidates = store.listProjects().filter((project) => new URL(project.url).origin === origin);
  const hiddenProject = candidates.find((project) => project.kind === 'url');
  const hasUsers = ({ signIns }: Project) => userNames.every((name) => findUser(signIns, name));
  if (hiddenProject && hasUsers(hiddenProject)) return hiddenProject;
  return (userNames.length ? candidates.find(hasUsers) : undefined) ?? hiddenProject;
}
