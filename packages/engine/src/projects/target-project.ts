import type { LaunchInput, Project, SessionTarget } from '@probe/contract';
import { isElectronAddress, toAppPath, toElectronAddress } from '../electron/electron-address.ts';
import { findElectronApp } from '../electron/find-app.ts';
import { assertUrlInScope } from '../safety/network-scope.ts';
import { findUser } from '../shared/sign-in-users.ts';
import type { Store } from '../storage/store.ts';

export function resolveTargetUrl(store: Store, target: SessionTarget) {
  if (target.mode === 'electron') return toElectronAddress(target.path);
  const url = target.mode === 'project' ? store.get('projects', target.projectId).url : target.url;
  if (url.startsWith('android:')) throw Error('Choose an APK to run this Android app.');
  return url;
}

/** Throws unless testers may open this address, or this desktop app can be started. */
export async function assertTargetReachable(targetUrl: string, localOnly: boolean) {
  if (isElectronAddress(targetUrl)) findElectronApp(toAppPath(targetUrl));
  else await assertUrlInScope(targetUrl, localOnly);
}

export async function assertTargetUsable(targetUrl: string, localOnly: boolean, input: LaunchInput) {
  await assertTargetReachable(targetUrl, localOnly);
  if (!isElectronAddress(targetUrl)) return;
  if (input.signInAs?.length || input.customTesters?.some((tester) => tester.signInAs))
    throw Error('Saved users are for web apps. Testers of a desktop app start signed out.');
  if (input.blockedPaths?.length) throw Error('Paths can only be blocked on a web address.');
}

/** Sessions on a bare URL are grouped under one hidden project per site. */
export function findOrCreateProject(store: Store, target: SessionTarget, userNames: string[] = []): Project {
  if (target.mode === 'project') return store.get('projects', target.projectId);
  if (target.mode === 'electron') return findOrCreateElectronProject(store, target.path);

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

/** Each app has one project, whichever way it is started. */
function findOrCreateElectronProject(store: Store, appPath: string) {
  const url = toElectronAddress(appPath);
  const known = store.listProjects().find((project) => project.url === url);
  if (known) return known;
  const { name, folder } = findElectronApp(toAppPath(url));
  return store.saveProject({
    id: crypto.randomUUID(),
    kind: 'project',
    name,
    path: folder ?? null,
    startCommand: null,
    url,
    createdAt: Date.now(),
    signIns: [],
  });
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
