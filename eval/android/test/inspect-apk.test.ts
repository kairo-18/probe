import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { type AndroidTools, SignatureRejected } from '../android-tools.ts';
import { inspectApk, isSamePermissions, readPermissionList, readSigners } from '../inspect-apk.ts';
import { MANIFEST, PERMISSIONS, SIGNER, SIGNERS, sampleTools } from './sample-apk.ts';

test('reports facts about the bytes it digested, and leaves no copy behind', async (context) => {
  const { apk, scratchDir } = await sampleFile(context);
  const inspected: string[] = [];
  const tools = sampleTools({
    printManifest: async (file) => {
      inspected.push(await readFile(file, 'utf8'));
      // The original changes meanwhile. The copy does not.
      await writeFile(apk, 'other bytes');
      return MANIFEST;
    },
  });
  const inspection = await inspectApk(apk, tools, scratchDir);
  assert.equal(inspection.failure, null);
  assert.equal(inspection.digest, sha256('sample bytes'));
  assert.deepEqual(inspected, ['sample bytes']);
  assert.deepEqual(inspection.facts?.signers, [SIGNER]);
  assert.deepEqual(await readdir(scratchDir), []);
});

test('refuses the result when the inspected copy changed', async (context) => {
  const { apk, scratchDir } = await sampleFile(context);
  const tools = sampleTools({
    listFiles: async (file) => {
      await chmod(file, 0o600);
      await writeFile(file, 'other bytes');
      return sampleTools().listFiles(file);
    },
  });
  const inspection = await inspectApk(apk, tools, scratchDir);
  assert.deepEqual([inspection.failure, inspection.facts], ['artifact-changed', null]);
});

test('every failed tool or unusable output keeps the build incomplete and unnamed', async (context) => {
  const { apk, scratchDir } = await sampleFile(context);
  const fail = async () => {
    throw Error('/Users/someone/secret.apk OutOfMemoryError');
  };
  const cases: [Partial<AndroidTools>, string][] = [
    [{ verifySigner: fail }, 'signer-tool-failed'],
    [{ verifySigner: async () => Promise.reject(new SignatureRejected()) }, 'signer-not-verified'],
    [{ verifySigner: async () => '' }, 'signer-malformed'],
    [{ printManifest: fail }, 'manifest-tool-failed'],
    [{ printManifest: async () => MANIFEST.slice(0, 500) }, 'manifest-malformed'],
    [{ listPermissions: fail }, 'permissions-tool-failed'],
    [{ listPermissions: async () => 'Error: /Users/someone\n' }, 'permissions-malformed'],
    [{ listPermissions: async () => '' }, 'permissions-disagree'],
    [{ listPermissions: async () => PERMISSIONS + 'android.permission.CAMERA\n' }, 'permissions-disagree'],
    [{ listFiles: fail }, 'file-list-tool-failed'],
    [{ listFiles: async () => '' }, 'file-list-malformed'],
  ];
  for (const [changes, failure] of cases) {
    const inspection = await inspectApk(apk, sampleTools(changes), scratchDir);
    assert.deepEqual([inspection.failure, inspection.facts], [failure, null]);
    assert.doesNotMatch(JSON.stringify(inspection), /someone|OutOfMemory/);
  }
});

test('a missing file is unreadable and has no digest', async (context) => {
  const { scratchDir } = await sampleFile(context);
  const inspection = await inspectApk(path.join(scratchDir, 'none.apk'), sampleTools(), scratchDir);
  assert.deepEqual(inspection, { digest: null, facts: null, failure: 'artifact-unreadable' });
});

test('a permission only declared for SDK 23 and later is kept, although the list leaves it out', async (context) => {
  const { apk, scratchDir } = await sampleFile(context);
  const declared = '<uses-permission-sdk-23 android:name="android.permission.INTERNET" /><application';
  const tools = sampleTools({ printManifest: async () => MANIFEST.replace('<application', declared) });
  const { facts } = await inspectApk(apk, tools, scratchDir);
  assert.deepEqual(
    facts?.permissions.find(({ name }) => name.endsWith('INTERNET')),
    { name: 'android.permission.INTERNET', onlyFromSdk23: true, maxSdkVersion: null },
  );
});

test('an app without permissions matches an empty list', async (context) => {
  const { apk, scratchDir } = await sampleFile(context);
  const tools = sampleTools({
    printManifest: async () => MANIFEST.replace(/<uses-permission[^>]*>/g, ''),
    listPermissions: async () => '',
  });
  assert.deepEqual((await inspectApk(apk, tools, scratchDir)).facts?.permissions, []);
});

test('keeps certificate digests only, for every signer, without the source stamp', () => {
  const second = 'ef'.repeat(32);
  const text = `${SIGNERS}Signer #2 certificate SHA-256 digest: ${second}\nSource Stamp Signer certificate SHA-256 digest: ${'00'.repeat(32)}\n`;
  assert.deepEqual(readSigners(text), [SIGNER, second]);
  assert.throws(() => readSigners('Signer #1 certificate SHA-256 digest: abc\n'));
  assert.throws(() => readSigners(`Signer #1 certificate DN: CN=x\n`));
});

test('reads signers by SDK range after a key rotation', () => {
  const [first, second, third] = ['0a', '0b', '0c'].map((byte) => byte.repeat(32));
  const text = [
    `Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate SHA-256 digest: ${second}`,
    `Signer (minSdkVersion=34 (dev release=true), maxSdkVersion=2147483647) certificate SHA-256 digest: ${third}`,
    `Signer (minSdkVersion=26, maxSdkVersion=32) certificate SHA-256 digest: ${first}`,
  ].join('\n');
  assert.deepEqual(readSigners(text), [first, second, third]);
});

test('a line that only looks like a signer adds none', () => {
  const other = '11'.repeat(32);
  const warning = `WARNING: META-INF/x certificate SHA-256 digest: ${other}\n`;
  const stamp = `Source Stamp Signer certificate SHA-256 digest: ${other}\n`;
  assert.deepEqual(readSigners(warning + SIGNERS + stamp), [SIGNER]);
  assert.throws(() => readSigners(warning + stamp));
  // A form this reader does not know could be a signer it would miss, so it is refused.
  for (const owner of ['Signer', 'Signer #0', 'Signer #1 (new)', 'Signer (minSdkVersion=x, maxSdkVersion=1)']) {
    assert.throws(() => readSigners(`${SIGNERS}${owner} certificate SHA-256 digest: ${other}\n`));
  }
});

test('reads the odd form of a permission with an upper SDK limit', () => {
  assert.deepEqual(readPermissionList(PERMISSIONS), ['android.permission.BLUETOOTH', 'android.permission.VIBRATE']);
  assert.deepEqual(readPermissionList('org.example.Outer$Inner\n'), ['org.example.Outer$Inner']);
  for (const malformed of ["a.B' maxSdkVersion='x", 'a..B', 'a.B extra', "' maxSdkVersion='30"]) {
    assert.throws(() => readPermissionList(malformed));
  }
});

async function sampleFile(context: TestContext) {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-inspect-'));
  const scratchDir = await mkdtemp(path.join(tmpdir(), 'probe-scratch-'));
  context.after(() => Promise.all([folder, scratchDir].map((each) => rm(each, { recursive: true, force: true }))));
  const apk = path.join(folder, 'app.apk');
  await writeFile(apk, 'sample bytes');
  return { apk, scratchDir };
}

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

test('reading storage comes with writing it, and nothing else comes by itself', () => {
  const [read, write] = ['READ', 'WRITE'].map((kind) => `android.permission.${kind}_EXTERNAL_STORAGE`) as [
    string,
    string,
  ];
  const declare = (...names: string[]) => names.map((name) => ({ name, onlyFromSdk23: false, maxSdkVersion: 28 }));
  assert.ok(isSamePermissions(declare(write), [write, read]));
  assert.ok(isSamePermissions(declare(write), [write]));
  assert.ok(!isSamePermissions(declare(read), [write, read]));
  assert.ok(!isSamePermissions(declare('android.permission.CAMERA'), ['android.permission.CAMERA', read]));
  assert.ok(!isSamePermissions(declare(write, read), [write]), 'what the manifest names has to be listed');
});
