// Inspects one APK. Everything reported is about one private copy, whose digest is checked before and after.
import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { chmod, copyFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { type AndroidTools, SignatureRejected } from './android-tools.ts';
import { type FileFacts, readFileList } from './apk-files.ts';
import { type ManifestFacts, type Permission, permissionName, readManifest } from './manifest.ts';

/** Fixed codes only. A tool's own words can hold local paths and names, so they never leave this file. */
export type Failure =
  | 'artifact-unreadable'
  | 'artifact-changed'
  | 'manifest-tool-failed'
  | 'manifest-malformed'
  | 'permissions-tool-failed'
  | 'permissions-malformed'
  | 'permissions-disagree'
  | 'file-list-tool-failed'
  | 'file-list-malformed'
  /** The APK is at fault. */
  | 'signer-not-verified'
  /** The tool is at fault, so this says nothing about the APK. */
  | 'signer-tool-failed'
  | 'signer-malformed';

export interface ApkFacts extends ManifestFacts, FileFacts {
  /** SHA-256 of every signing certificate. */
  signers: string[];
}

export interface Inspection {
  digest: string | null;
  facts: ApkFacts | null;
  failure: Failure | null;
}

class InspectionError extends Error {
  readonly failure: Failure;
  constructor(failure: Failure) {
    super(failure);
    this.failure = failure;
  }
}

export async function inspectApk(source: string, tools: AndroidTools, scratchDir: string): Promise<Inspection> {
  const copy = path.join(scratchDir, randomUUID() + '.apk');
  let digest: string | null = null;
  try {
    digest = await attempt('artifact-unreadable', () => copyAndDigest(source, copy));
    const facts = await readFacts(copy, tools);
    const digestAfter = await attempt('artifact-changed', () => digestFile(copy));
    if (digestAfter !== digest) throw new InspectionError('artifact-changed');
    return { digest, facts, failure: null };
  } catch (error) {
    if (!(error instanceof InspectionError)) throw error;
    return { digest, facts: null, failure: error.failure };
  } finally {
    await rm(copy, { force: true });
  }
}

async function copyAndDigest(source: string, copy: string) {
  await copyFile(source, copy, constants.COPYFILE_EXCL);
  await chmod(copy, 0o400);
  return digestFile(copy);
}

async function digestFile(file: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function readFacts(apk: string, tools: AndroidTools): Promise<ApkFacts> {
  const signerText = await attempt('signer-tool-failed', () => verifySigner(apk, tools));
  const manifestText = await attempt('manifest-tool-failed', () => tools.printManifest(apk));
  const permissionsText = await attempt('permissions-tool-failed', () => tools.listPermissions(apk));
  const filesText = await attempt('file-list-tool-failed', () => tools.listFiles(apk));
  const signers = await attempt('signer-malformed', () => readSigners(signerText));
  const manifest = await attempt('manifest-malformed', () => readManifest(manifestText));
  const listed = await attempt('permissions-malformed', () => readPermissionList(permissionsText));
  if (!isSamePermissions(manifest.permissions, listed)) throw new InspectionError('permissions-disagree');
  return { ...manifest, ...(await attempt('file-list-malformed', () => readFileList(filesText))), signers };
}

async function verifySigner(apk: string, tools: AndroidTools) {
  try {
    return await tools.verifySigner(apk);
  } catch (error) {
    throw error instanceof SignatureRejected ? new InspectionError('signer-not-verified') : error;
  }
}

async function attempt<T>(failure: Failure, step: () => T | Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    throw error instanceof InspectionError ? error : new InspectionError(failure);
  }
}

/**
 * apksigner names a signer `Signer #1`, or by SDK range after a key rotation. A line that starts otherwise is no signer:
 * `WARNING: …` repeats text from the APK, and `Source Stamp Signer` says who distributed the file, not who signed it.
 */
const SIGNER_LINE =
  /^Signer (?:#[1-9]\d*|\(minSdkVersion=\d+(?: \(dev release=true\))?, maxSdkVersion=\d+\)) certificate SHA-256 digest: ([0-9a-f]{64})$/;

export function readSigners(text: string) {
  const signers = text
    .split(/\r?\n/)
    .filter((line) => /^Signer .*certificate SHA-256 digest:/.test(line))
    .map((line) => {
      const [, digest] = SIGNER_LINE.exec(line) ?? [];
      if (!digest) throw Error('Unexpected signer line');
      return digest;
    });
  if (signers.length === 0) throw Error('No signer');
  return [...new Set(signers)].sort();
}

/** `apkanalyzer manifest permissions` prints a limited permission as `NAME' maxSdkVersion='30`. */
export function readPermissionList(text: string) {
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [, name] = /^([^']+)(?:' maxSdkVersion='\d{1,10})?$/.exec(line) ?? [];
      return permissionName(name);
    });
}

/** Android gives the second one to every app that asks for the first. The list says so, and the manifest does not. */
const IMPLIED = new Map([['android.permission.WRITE_EXTERNAL_STORAGE', 'android.permission.READ_EXTERNAL_STORAGE']]);

/** The list leaves out uses-permission-sdk-23, so only the manifest shows those. Anything else has to match. */
export function isSamePermissions(declared: Permission[], listed: string[]) {
  const all = new Set(declared.map(({ name }) => name));
  const expected = declared.filter(({ onlyFromSdk23 }) => !onlyFromSdk23).map(({ name }) => name);
  const implied = new Set([...all].map((name) => IMPLIED.get(name)));
  return listed.every((name) => all.has(name) || implied.has(name)) && expected.every((name) => listed.includes(name));
}
