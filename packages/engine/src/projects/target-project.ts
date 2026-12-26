import type { Project, SessionTarget } from '@probe/contract';
import type { Store } from '../storage/store.ts';

export function resolveTargetUrl(store: Store, target: SessionTarget) {
  return target.mode === 'project' ? store.get('projects', target.projectId).url : target.url;
}

/** Sessions on a bare URL are grouped under one hidden project per site. */
export function findOrCreateProject(store: Store, target: SessionTarget, needsSignIn = false): Project {
  if (target.mode === 'project') return store.get('projects', target.projectId);

  const base = { id: crypto.randomUUID(), createdAt: Date.now(), url: target.url };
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
    findProjectOfSite(store, target.url, needsSignIn) ??
    store.saveProject({ ...base, kind: 'url', name: new URL(target.url).host, path: null, startCommand: null })
  );
}

/** The command line knows only the address: a sign-in saved for a project on it serves as well. */
function findProjectOfSite(store: Store, url: string, needsSignIn: boolean) {
  const { origin } = new URL(url);
  const candidates = store.listProjects().filter((project) => new URL(project.url).origin === origin);
  const hiddenProject = candidates.find((project) => project.kind === 'url');
  if (!needsSignIn || hiddenProject?.signInSavedAt) return hiddenProject;
  return candidates.find((project) => project.signInSavedAt) ?? hiddenProject;
}
