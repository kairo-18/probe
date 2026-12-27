import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import type { Settings } from '@probe/contract';
import { openWithSystem } from '../shared/open-with-system.ts';
import type { Store } from '../storage/store.ts';

/** Opens the likely source of a bug in the user's editor. */
export async function openFindingSource(store: Store, findingId: string) {
  const finding = store.get('findings', findingId);
  const { path: projectDir } = store.get('projects', store.get('sessions', finding.sessionId).projectId);
  if (!finding.where) throw Error('This bug has no source position.');
  if (!projectDir) throw Error('This project has no folder. Edit the project to add one.');
  await openWithSystem(sourceLink(projectDir, finding.where, store.settings.editor));
}

/**
 * The link that opens "src/x.tsx:61" in an editor.
 * The position comes from the tested page, so only an existing file inside the project folder is accepted.
 */
export function sourceLink(projectDir: string, position: string, editor: Settings['editor'] = 'vscode') {
  const [, path = '', line = '1'] = /^(.*?)(?::(\d+))?(?::\d+)?$/.exec(position) ?? [];
  const candidate = join(projectDir, path);
  const isFile = existsSync(candidate) && statSync(candidate).isFile();
  const file = isFile ? realpathSync(candidate) : '';
  const fromProject = relative(realpathSync(projectDir), file);
  if (!file || fromProject.startsWith('..') || isAbsolute(fromProject))
    throw Error(`${path} was not found in the project folder.`);
  return `${editor}://file${file.split('/').map(encodeURIComponent).join('/')}:${line}`;
}
