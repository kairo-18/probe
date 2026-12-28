import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

export const JOT = join(import.meta.dirname, '../../../fixtures/jot');
/** Electron apps can only be tested on macOS. */
export const isSupported = process.platform === 'darwin';

type Edit = [file: string, before: string, after: string];

/** Another build of Jot, for example one with a bug fixed. */
export function copyJot(context: TestContext, ...edits: Edit[]) {
  const folder = mkdtempSync(join(tmpdir(), 'jot-'));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(JOT, folder, { recursive: true, filter: (source) => !source.includes('node_modules') });
  symlinkSync(join(JOT, 'node_modules'), join(folder, 'node_modules'));
  for (const [file, before, after] of edits) {
    const source = readFileSync(join(folder, file), 'utf8');
    if (!source.includes(before)) throw Error('Not in ' + file + ': ' + before);
    writeFileSync(join(folder, file), source.replace(before, after));
  }
  return folder;
}

/** Folders that this process made for apps under test and their programs. */
export function listOwnFolders() {
  return readdirSync('/tmp').filter((name) => name.startsWith(`probe-app-${process.pid}-`));
}
