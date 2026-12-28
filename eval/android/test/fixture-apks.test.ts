// Real tools on locally built fixture APKs. Opt-in: PROBE_ANDROID=1 with ANDROID_HOME and JAVA_HOME.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { type AndroidTools, findAndroidTools } from '../android-tools.ts';
import { inspectApk } from '../inspect-apk.ts';

const run = promisify(execFile);
const { PROBE_ANDROID, ANDROID_HOME, JAVA_HOME } = process.env;
const VARIANTS = ['broken', 'corrected', 'delayed-broken', 'delayed-corrected', 'dead-button'];

test('real tools read the fixture APKs and refuse a damaged one', { skip: PROBE_ANDROID !== '1' }, async (context) => {
  assert.ok(ANDROID_HOME && JAVA_HOME, 'Set ANDROID_HOME and JAVA_HOME');
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-fixture-'));
  const scratchDir = await mkdtemp(path.join(tmpdir(), 'probe-scratch-'));
  context.after(() => Promise.all([folder, scratchDir].map((each) => rm(each, { recursive: true, force: true }))));
  const build = path.join(import.meta.dirname, '../../../fixtures/android/build.ts');
  await run(process.execPath, [build, '--out', folder]);
  const tools = await findAndroidTools(ANDROID_HOME, JAVA_HOME, scratchDir);
  const inspections = await Promise.all(
    VARIANTS.map((variant) => inspectApk(path.join(folder, `fixture-${variant}.apk`), tools, scratchDir)),
  );
  for (const { failure, facts } of inspections) {
    assert.equal(failure, null);
    assert.deepEqual([facts?.applicationId, facts?.permissions, facts?.abis], ['dev.probe.fixture', [], []]);
  }
  assert.equal(new Set(inspections.map(({ digest }) => digest)).size, VARIANTS.length);
  assert.equal(new Set(inspections.flatMap(({ facts }) => facts?.signers)).size, 1);

  for (const { facts } of inspections) {
    const component = 'dev.probe.fixture.MainActivity';
    assert.deepEqual(facts?.launchers, [{ component, aliasOf: null, isEnabled: true, isExported: true }]);
  }
  await checkSignerForms(folder, tools, scratchDir, inspections[0]?.facts?.signers);

  const damaged = path.join(folder, 'fixture-broken.apk');
  const file = await open(damaged, 'r+');
  await file.write('damaged', 200);
  await file.close();
  assert.equal((await inspectApk(damaged, tools, scratchDir)).failure, 'signer-not-verified');
  await writeFile(damaged, 'not an archive');
  assert.equal((await inspectApk(damaged, tools, scratchDir)).failure, 'signer-not-verified');
});

/** The two other ways apksigner names signers: several at once, and one for each SDK range after a rotation. */
async function checkSignerForms(folder: string, tools: AndroidTools, scratchDir: string, ownSigners: string[] = []) {
  assert.ok(ANDROID_HOME && JAVA_HOME);
  const env = { PATH: `${JAVA_HOME}/bin:/usr/bin:/bin`, JAVA_HOME, HOME: folder };
  const apksigner = (...args: string[]) => run(path.join(ANDROID_HOME, 'build-tools/36.0.0/apksigner'), args, { env });
  const second = path.join(folder, 'second.keystore');
  const secrets = ['-storepass', 'fixture', '-keypass', 'fixture', '-dname', 'CN=Second'];
  const kind = ['-alias', 'second', '-keyalg', 'RSA', '-keysize', '2048'];
  await run(path.join(JAVA_HOME, 'bin/keytool'), ['-genkeypair', '-keystore', second, ...secrets, ...kind], { env });
  const signer = (file: string) => ['--ks', file, '--ks-pass', 'pass:fixture'];
  const both = [...signer(path.join(folder, 'test.keystore')), '--next-signer', ...signer(second)];
  const unsigned = path.join(folder, 'work/broken/aligned.apk');

  const together = path.join(folder, 'together.apk');
  await apksigner('sign', ...both, '--v3-signing-enabled', 'false', '--out', together, unsigned);
  assert.match(await tools.verifySigner(together), /^Signer #2 certificate SHA-256/m);

  const lineage = path.join(folder, 'lineage');
  const [oldSigner, newSigner] = [signer(path.join(folder, 'test.keystore')), signer(second)];
  await apksigner('rotate', '--out', lineage, '--old-signer', ...oldSigner, '--new-signer', ...newSigner);
  const rotated = path.join(folder, 'rotated.apk');
  const range = ['--lineage', lineage, '--rotation-min-sdk-version', '33'];
  await apksigner('sign', ...both, ...range, '--out', rotated, unsigned);
  assert.match(
    await tools.verifySigner(rotated),
    /^Signer \(minSdkVersion=33, maxSdkVersion=\d+\) certificate SHA-256/m,
  );

  const forms = await Promise.all([together, rotated].map((apk) => inspectApk(apk, tools, scratchDir)));
  for (const { failure, facts } of forms) {
    assert.equal(failure, null);
    assert.equal(facts?.signers.length, 2);
    assert.ok(ownSigners.every((own) => facts?.signers.includes(own)));
  }
}
