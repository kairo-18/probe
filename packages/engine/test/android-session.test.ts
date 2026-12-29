import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidLaunchInput } from '@probe/contract';
import { systemClock } from '../src/android/journey/settle.ts';
import { startEngine } from '../src/engine/start-engine.ts';
import type { OpenAndroidDevice } from '../src/android/device.ts';
import { createScriptedHarness, SCRIPTED_MODEL_REF, type TesterScript } from '../src/testing/scripted-harness.ts';

const launch: AndroidLaunchInput = {
  apk: '/private/broken.apk',
  instructions: 'Check cart',
  maxMinutes: 5,
  journey: {
    actions: [{ kind: 'tap', target: 'id/add' }],
    check: { target: 'id/count', expected: '1' },
  },
};

async function setup(context: TestContext, script?: TesterScript) {
  // The real rules for a settled screen, without the seconds they take.
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'android-session-'));
  const calls = { opens: 0, closes: 0, resets: 0, taps: 0 };
  const openAndroidDevice: OpenAndroidDevice = async (apk) => {
    calls.opens++;
    let count = 0;
    const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
    const read = async () => ({
      nodes: [
        { ...node, id: 'dev.cart:id/add', text: 'Add' },
        { ...node, id: 'dev.cart:id/count', text: String(count) },
      ],
      jpeg: Buffer.from([255, 216, 255, 217]),
    });
    return {
      build: {
        packageName: 'dev.cart',
        signer: apk === '/other.apk' ? 'b' : 'a',
        digest: apk === launch.apk ? 'd' : 'e',
      },
      read,
      async reset() {
        calls.resets++;
        count = 0;
        return read();
      },
      async act() {
        calls.taps++;
        count += apk === launch.apk ? 2 : 1;
      },
      async close() {
        calls.closes++;
      },
    };
  };
  const options = {
    dataDir,
    openAndroidDevice,
    verifyReplays: 1 as const,
    harnesses: script ? [createScriptedHarness(script)] : [],
  };
  const engine = await startEngine(options);
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  async function done(id: string) {
    for (let n = 0; n < 500; n++) {
      const session = await engine.rpc('session.get', { id });
      if (session.endedAt) return session;
      await sleep(50);
    }
    throw Error('Android run never ended');
  }
  return { ...engine, options, calls, done };
}

test('Android RPC validates before opening and releases a paused device on stop', async (context) => {
  const { rpc, calls } = await setup(context);
  assert.ok((await rpc('app.bootstrap', {})).androidEnabled);
  for (const bad of [
    { apk: 'relative.apk' },
    { modelRef: 'pi:fake/none' },
    { journey: undefined },
    { journey: { actions: [], check: launch.journey!.check } },
    { journey: { ...launch.journey!, check: { target: 'id/count', expected: 'password: abc123' } } },
  ])
    await assert.rejects(rpc('android.launch', { ...launch, ...bad }));
  assert.equal(calls.opens, 0);
  const { id } = await rpc('android.launch', launch);
  await assert.rejects(rpc('android.launch', launch), /using the emulator/);
  await rpc('session.pause', { id });
  assert.equal((await rpc('session.get', { id })).testers[0]?.status, 'paused');
  await rpc('session.resume', { id });
  await rpc('session.pause', { id });
  await rpc('session.stop', { id });
  assert.equal((await rpc('session.get', { id })).endReason, 'user-stopped');
  assert.equal(calls.closes, 1);
  assert.equal(calls.taps, 0);
});

test('Android routes the scripted harness only to native tools and records frames', async (context) => {
  const { rpc, done, calls } = await setup(context, async (call, _, prompt, names) => {
    assert.equal(prompt, launch.instructions);
    assert.deepEqual(names.sort(), [
      'back',
      'check_text',
      'check_visible',
      'finish',
      'hold',
      'read_screen',
      'swipe',
      'tap',
      'type',
    ]);
    assert.match(await call('read_screen'), /dev.cart:id\/add/);
    await call('tap', { target: 'Add' });
    assert.match(await call('check_text', launch.journey!.check), /matched/);
    await call('finish');
  });
  const { id } = await rpc('android.launch', {
    ...launch,
    apk: '/corrected.apk',
    journey: undefined,
    modelRef: SCRIPTED_MODEL_REF,
  });
  const session = await done(id);
  assert.equal(session.endReason, 'completed', session.testers[0]?.statusReason ?? '');
  assert.equal(session.findings.length, 0);
  assert.deepEqual(
    session.events.map((evt) => evt.verb),
    ['open', 'tap', 'check'],
  );
  assert.equal(calls.closes, 1);
  const frames = await rpc('session.frames', { id, testerId: session.testers[0]!.id });
  assert.deepEqual(
    frames.frames.map((frame) => frame.offset),
    [0, 4, 8],
  );
});

test('a native finding replays without a model and keeps its recording across APK comparisons', async (context) => {
  const { rpc, done, calls, close, options } = await setup(context);
  const { id } = await rpc('android.launch', launch);
  const session = await done(id);
  assert.equal(session.endReason, 'completed', session.testers[0]?.statusReason ?? '');
  assert.equal(calls.resets, 2);
  assert.equal(calls.taps, 2);
  assert.equal(calls.closes, 1);
  assert.ok(!JSON.stringify(session).includes(launch.apk));
  const finding = session.findings[0]!;
  assert.equal(finding.verification, 'Verified');
  assert.deepEqual(finding.android, launch.journey);
  assert.equal(session.events[1]?.box?.x, 2);
  await assert.rejects(rpc('finding.verify', { id: finding.id }), /APK/);
  await assert.rejects(rpc('finding.export', { ids: [finding.id], format: 'Playwright stub' }), /Android/);
  await close();
  const next = await startEngine(options);
  context.after(() => next.close());
  await assert.rejects(next.rpc('android.verify', { id: finding.id, apk: '/other.apk' }), /same Android package/);
  assert.equal(calls.resets, 2);
  const result = await next.rpc('android.verify', { id: finding.id, apk: '/corrected.apk' });
  assert.equal(result.verification, 'No longer reproduces');
  assert.equal(calls.closes, 3);
  assert.deepEqual((await next.rpc('session.get', { id })).findings[0], finding);
});
