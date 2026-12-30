// What a result was measured with. Rows of different identities are never one run.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { cpus, release } from 'node:os';
import path from 'node:path';
import { PROBE_TOOLS } from './setup.ts';

const FIXTURE = path.resolve(import.meta.dirname, '../../../fixtures/android');

/** Host and tools of Probe's side. Equal in a run and in the Studio checks that belong to it. */
export async function describeProbeSetup(): Promise<Record<string, string>> {
  return {
    os: `darwin-${release()}`,
    host: `${process.arch} ${cpus()[0]?.model ?? 'unknown'}`,
    node: process.versions.node,
    ...PROBE_TOOLS,
    // Each build has a key and a digest of its own. Its source does not change with it.
    fixtureSource: await digestFixture(),
  };
}

export async function describeDriver(appium: string) {
  const readPackage = async (file: string) =>
    (JSON.parse(await readFile(path.join(appium, file), 'utf8')) as { version: string }).version;
  return {
    appium: await readPackage('server/node_modules/appium/package.json'),
    uiautomator2: await readPackage('drivers/node_modules/appium-uiautomator2-driver/package.json'),
  };
}

async function digestFixture() {
  const entries = await readdir(FIXTURE, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.'));
  return digestFiles(files.map((entry) => path.join(entry.parentPath, entry.name)).sort());
}

/** Over this folder, because a commit does not identify uncommitted code. */
export async function digestRunner() {
  const names = (await readdir(import.meta.dirname)).filter((name) => name.endsWith('.ts')).sort();
  return digestFiles(names.map((name) => path.join(import.meta.dirname, name)));
}

/** Equal to `cat <files> | shasum -a 256`. Streams files so large APKs do not spike memory. */
export async function digestFiles(files: string[]) {
  const hash = createHash('sha256');
  for (const file of files) {
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}
