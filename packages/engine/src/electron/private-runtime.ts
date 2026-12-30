import { execFile } from 'node:child_process';
import { lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { bundleIdOf, createAppFolder, forgetApp, removeAppFolder } from './app-folders.ts';

const run = promisify(execFile);
const EDIT_PLIST = '/usr/bin/plutil';
/** What the app would otherwise announce to macOS: links and files that it opens. */
const ANNOUNCEMENTS = ['CFBundleURLTypes', 'CFBundleDocumentTypes'];

/**
 * Copies of the program that runs an app, with an identity of their own. Started from its own place, macOS would take
 * it for the installed app: all Electron projects share one ID, so links meant for the user's own app would go astray.
 * One copy serves all testers of an engine, because macOS checks a new one for over a second when it first starts.
 */
export class PrivateRuntimes {
  private readonly copies = new Map<string, Promise<string>>();
  private readonly folders: string[] = [];

  /** Returns the program to start. */
  prepare(bundle: string) {
    const key = `${bundle} ${versionOf(bundle)}`;
    const existing = this.copies.get(key);
    if (existing) return existing;
    const copy = this.copy(bundle);
    this.copies.set(key, copy);
    copy.catch(() => this.copies.delete(key));
    return copy;
  }

  async remove() {
    await Promise.allSettled(this.copies.values());
    this.copies.clear();
    for (const folder of this.folders.splice(0)) {
      await forgetApp(folder);
      await removeAppFolder(folder);
    }
  }

  private async copy(bundle: string) {
    const folder = createAppFolder();
    this.folders.push(folder);
    try {
      const copy = join(folder, basename(bundle));
      // -c shares the data on disk until one side changes it, so this takes a moment and no space.
      await run('/bin/cp', ['-cR', bundle, copy]).catch(() => run('/bin/cp', ['-R', bundle, copy]));
      const plist = assertContainedFile(copy, 'Contents/Info.plist');
      await run(EDIT_PLIST, ['-replace', 'CFBundleIdentifier', '-string', bundleIdOf(folder), plist]);
      // Without a Dock icon, and never in front.
      await run(EDIT_PLIST, ['-replace', 'LSUIElement', '-bool', 'true', plist]);
      for (const key of ANNOUNCEMENTS) await run(EDIT_PLIST, ['-remove', key, plist]).catch(() => {});
      const { stdout } = await run(EDIT_PLIST, ['-extract', 'CFBundleExecutable', 'raw', plist]);
      return resolveBundleExecutable(copy, stdout.trim());
    } catch (error) {
      const index = this.folders.indexOf(folder);
      if (index >= 0) this.folders.splice(index, 1);
      await removeAppFolder(folder);
      throw error;
    }
  }
}

/** Verifies every path component under `root` is a real entry inside `root` (no symlinks escaping the copy). */
function assertContainedFile(root: string, relativePath: string) {
  const realRoot = realpathSync(root);
  let current = root;
  for (const part of relativePath.split('/')) {
    current = join(current, part);
    if (lstatSync(current).isSymbolicLink()) throw Error('App bundle contains a symlink at ' + relativePath);
  }
  const realTarget = realpathSync(current);
  if (!realTarget.startsWith(realRoot + sep)) throw Error('App bundle path escapes its copy');
  return realTarget;
}

function resolveBundleExecutable(copy: string, executableName: string) {
  if (
    !executableName ||
    executableName === '.' ||
    executableName === '..' ||
    basename(executableName) !== executableName
  )
    throw Error('Invalid CFBundleExecutable in app bundle');
  const macOsDir = realpathSync(join(copy, 'Contents/MacOS'));
  const candidate = join(macOsDir, executableName);
  const realCandidate = realpathSync(candidate);
  if (!realCandidate.startsWith(macOsDir + sep)) throw Error('CFBundleExecutable escapes Contents/MacOS');
  return realCandidate;
}

/** Changes when the app is built again. */
function versionOf(bundle: string) {
  return ['Contents/Info.plist', 'Contents/Resources', 'Contents/Resources/app.asar', 'Contents/Resources/app']
    .map((name) => statSync(join(bundle, name), { throwIfNoEntry: false })?.mtimeMs ?? 0)
    .join('-');
}
