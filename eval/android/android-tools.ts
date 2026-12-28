// The pinned SDK tools that read an APK. They never contact a device. Their stderr can hold local paths,
// so it is only searched for fixed words and a failure is reported as a code.
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { SetupError } from './setup-error.ts';

const COMMAND_LINE_TOOLS = '19.0';
const BUILD_TOOLS = '36.0.0';
/** apkanalyzer refuses anything older. */
const OLDEST_JAVA = 17;
const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const run = promisify(execFile);

export interface AndroidTools {
  setupId: string;
  printManifest: (apk: string) => Promise<string>;
  listPermissions: (apk: string) => Promise<string>;
  listFiles: (apk: string) => Promise<string>;
  /** Rejects with SignatureRejected when the APK is at fault, and with another error when the tool is. */
  verifySigner: (apk: string) => Promise<string>;
}

export class SignatureRejected extends Error {}

/** `scratchDir` becomes the tools' home, so they do not touch the developer's own Android settings. */
export async function findAndroidTools(sdk: string, javaHome: string, scratchDir: string): Promise<AndroidTools> {
  // The tools run in the scratch folder, where a relative path would point elsewhere.
  const read = programReader(path.resolve(javaHome), scratchDir);
  const java = path.join(path.resolve(javaHome), 'bin', 'java');
  const buildTools = path.join(path.resolve(sdk), 'build-tools', BUILD_TOOLS);
  const commandLineTools = await findCommandLineTools(path.resolve(sdk));
  await requireRevision('build-tools', [buildTools], BUILD_TOOLS);
  const apkanalyzer = path.join(commandLineTools, 'bin', 'apkanalyzer');
  const apksigner = path.join(buildTools, 'lib', 'apksigner.jar');
  await requireFile(apkanalyzer, constants.X_OK, 'apkanalyzer is missing or not executable');
  await requireFile(apksigner, constants.R_OK, 'apksigner.jar is missing or not readable');
  const javaVersion = await requireJava(() => read(java, ['--version']));
  return {
    setupId: `cmdline-tools-${COMMAND_LINE_TOOLS}_build-tools-${BUILD_TOOLS}_java-${javaVersion}`,
    printManifest: (apk) => read(apkanalyzer, ['manifest', 'print', apk]),
    listPermissions: (apk) => read(apkanalyzer, ['manifest', 'permissions', apk]),
    listFiles: (apk) => read(apkanalyzer, ['files', 'list', apk]),
    verifySigner: (apk) => read(java, ['-jar', apksigner, 'verify', '--print-certs', apk]).catch(explainRejection),
  };
}

function programReader(javaHome: string, scratchDir: string) {
  const env = {
    PATH: [path.join(javaHome, 'bin'), '/usr/bin', '/bin'].join(':'),
    JAVA_HOME: javaHome,
    HOME: scratchDir,
    ANDROID_USER_HOME: scratchDir,
    JAVA_OPTS: `-Duser.home=${scratchDir}`,
    LANG: 'en_US.UTF-8',
  };
  const options = { env, cwd: scratchDir, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES };
  return async (program: string, args: string[]) => (await run(program, args, options)).stdout;
}

/** The SDK manager installs a pinned version in a folder of that name, and the newest one in `latest`. */
function findCommandLineTools(sdk: string) {
  const folders = [COMMAND_LINE_TOOLS, 'latest'].map((name) => path.join(sdk, 'cmdline-tools', name));
  return requireRevision('cmdline-tools', folders, COMMAND_LINE_TOOLS);
}

/** The first folder that holds the expected revision. */
async function requireRevision(tools: string, folders: string[], expected: string) {
  const found: string[] = [];
  for (const folder of folders) {
    const properties = await readFile(path.join(folder, 'source.properties'), 'utf8').catch(() => '');
    const revision = /^Pkg\.Revision=\s*([\w. -]{1,40}?)\s*$/m.exec(properties)?.[1];
    if (revision === expected) return folder;
    if (revision) found.push(revision);
  }
  throw new SetupError(`Needs Android ${tools} ${expected}, found ${found.join(' and ') || 'none'}`);
}

async function requireFile(file: string, mode: number, message: string) {
  const isFile = await stat(file).then(
    (entry) => entry.isFile(),
    () => false,
  );
  const isUsable = await access(file, mode).then(
    () => true,
    () => false,
  );
  if (!isFile || !isUsable) throw new SetupError(message);
}

async function requireJava(printVersion: () => Promise<string>) {
  const text = await printVersion().catch(() => {
    throw new SetupError('Java in JAVA_HOME does not run');
  });
  const version = /^\S+ (\d[\d.]*)/.exec(text)?.[1];
  if (!version || Number.parseInt(version, 10) < OLDEST_JAVA) {
    throw new SetupError(`Needs Java ${OLDEST_JAVA} or later, found ${version ?? 'an unknown version'}`);
  }
  return version;
}

/** apksigner ends with 1 both for a bad APK and for its own faults. Only its words tell them apart. */
function explainRejection(error: Error & { stderr?: string }): never {
  const isRejected = /^DOES NOT VERIFY$|^Exception in thread "main" \S+\.ApkFormatException\b/m.test(
    error.stderr ?? '',
  );
  throw isRejected ? new SignatureRejected() : error;
}
