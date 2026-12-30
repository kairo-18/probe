import type { AndroidBuild, Project } from '@probe/contract';
import type { Store } from '../storage/store.ts';

type AppIdentity = Pick<AndroidBuild, 'packageName' | 'signer'>;

/** Builds of one developer. Another signer is another app, also for Android. */
export const androidAddress = ({ packageName, signer }: AppIdentity) => `android://${packageName}/${signer}`;

export const isAndroidAddress = (address: string) => address.startsWith('android://');

export function findOrCreateAndroidProject(store: Store, build: AppIdentity): Project {
  const url = androidAddress(build);
  return (
    store.listProjects().find((project) => project.url === url) ??
    store.saveProject({
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      url,
      name: build.packageName,
      kind: 'url',
      path: null,
      startCommand: null,
      signIns: [],
    })
  );
}
