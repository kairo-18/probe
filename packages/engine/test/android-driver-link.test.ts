import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { openWith } from '../src/android/driver/open-device.ts';

async function fakeWorker(context: TestContext, cleanup = 'clean') {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-android-link-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const reportFile = path.join(folder, 'cleanup.json');
  const script = path.join(import.meta.dirname, 'android-driver-fake-worker.ts');
  const env = { FAKE_REPORT: reportFile, FAKE_CLEANUP: cleanup };
  return { program: { node: process.execPath, script, env, isDebugging: false }, reportFile };
}

const never = new AbortController().signal;

test('a device answers, keeps working after a refused action, and removes the report when closed', async (context) => {
  const { program, reportFile } = await fakeWorker(context);
  const device = await openWith(program, '/app.apk', never);
  assert.equal(device.build.packageName, 'dev.probe.fixture');
  await assert.rejects(device.act({ kind: 'tap', target: 'add' }), /disabled/);
  assert.deepEqual(await device.read(), { nodes: [], jpeg: Buffer.from('jpeg') });
  await assert.rejects(openWith(program, '/app.apk', never), /one at a time/);
  await device.close();
  await device.close();
  assert.equal(existsSync(reportFile), false);
  await assert.rejects(device.read(), /was closed/);
});

test('a refused build and an abort while opening both clean up before they reject', async (context) => {
  const refused = await fakeWorker(context);
  await assert.rejects(openWith(refused.program, '/refused.apk', never), /refused/);
  assert.equal(existsSync(refused.reportFile), false);

  const hanging = await fakeWorker(context);
  const controller = new AbortController();
  const opening = openWith(hanging.program, '/hangs.apk', controller.signal);
  setTimeout(() => controller.abort(Error('stopped by the person')), 500);
  await assert.rejects(opening, /stopped by the person/);
  assert.equal(existsSync(hanging.reportFile), false);
});

test('an abort after opening closes the device', async (context) => {
  const { program } = await fakeWorker(context);
  const controller = new AbortController();
  const device = await openWith(program, '/app.apk', controller.signal);
  controller.abort(Error('stopped by the person'));
  await assert.rejects(device.read(), /stopped by the person/);
  await device.close();
});

test('a crashed worker fails the call, and an unconfirmed cleanup is not hidden', async (context) => {
  const { program } = await fakeWorker(context, 'left-something');
  const device = await openWith(program, '/app.apk', never);
  await assert.rejects(device.reset(), /ended unexpectedly/);
  await assert.rejects(device.close(), /not confirmed/);
});

test('a worker that cannot start is an error, not a wait', async (context) => {
  const { program } = await fakeWorker(context);
  await assert.rejects(openWith({ ...program, node: '/missing/node' }, '/app.apk', never), /ended unexpectedly/);
});

test(
  'the real worker refuses a missing APK before any Android tool starts, and removes its folder',
  { skip: process.platform !== 'darwin' || process.arch !== 'arm64' },
  async () => {
    const script = path.join(import.meta.dirname, '../src/android/driver/device-worker.ts');
    const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ANDROID_HOME: '/missing', JAVA_HOME: '/missing' };
    const program = { node: process.execPath, script, env, isDebugging: false };
    // Beside a running Android Studio it already refuses to start. A failed cleanup would be part of the message.
    await assert.rejects(openWith(program, '/missing.apk', never), (error: Error) => {
      assert.match(error.message, /not a readable file$|Nothing was started or touched$/);
      return true;
    });
  },
);
