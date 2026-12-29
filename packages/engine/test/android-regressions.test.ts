import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidLaunchInput } from '@probe/contract';
import { replayLimitMs } from '../src/android/android-sessions.ts';
import type { OpenAndroidDevice } from '../src/android/device.ts';
import { systemClock } from '../src/android/journey/settle.ts';
import { androidCheckStatus } from '../src/engine/regressions.ts';
import { startEngine } from '../src/engine/start-engine.ts';

const BROKEN = '/private/broken.apk';
const FIXED = '/private/fixed.apk';
const DRIFTED = '/private/drifted.apk';
const FAILING = '/private/failing.apk';
const OTHER_SIGNER = '/private/other.apk';
/** What one tap adds to the count. The check expects 1 and the bug shows 2. */
const COUNT_PER_TAP: Record<string, number> = { [BROKEN]: 2, [DRIFTED]: 3 };

const launch: AndroidLaunchInput = {
  apk: BROKEN,
  instructions: 'Check cart',
  maxMinutes: 5,
  journey: {
    actions: [{ kind: 'tap', target: 'id/add' }],
    check: { target: 'id/count', expected: '1' },
  },
};

function createFakeDevices() {
  const calls = { opens: 0, closes: 0, resets: 0 };
  const gate = { opening: Promise.resolve() };
  const open: OpenAndroidDevice = async (apk) => {
    calls.opens++;
    await gate.opening;
    let count = 0;
    const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
    const read = async () => ({
      nodes: [
        { ...node, id: 'dev.cart:id/add', text: 'Add' },
        { ...node, id: 'dev.cart:id/count', text: String(count) },
      ],
    });
    return {
      build: {
        packageName: 'dev.cart',
        signer: apk === OTHER_SIGNER ? 'b' : 'a',
        digest: 'digest of ' + apk.split('/').at(-1)!.replace('.apk', ''),
      },
      read,
      async reset() {
        calls.resets++;
        if (apk === FAILING) throw Error(`Could not start ${apk}`);
        count = 0;
        return read();
      },
      async act() {
        count += COUNT_PER_TAP[apk] ?? 1;
      },
      async close() {
        calls.closes++;
      },
    };
  };
  return { calls, gate, open };
}

/** The real rules for a settled screen, without the seconds they take. */
function skipWaiting(context: TestContext) {
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
}

/** An engine with one verified Android bug. */
async function setup(context: TestContext) {
  skipWaiting(context);
  const dataDir = mkdtempSync(join(tmpdir(), 'android-regressions-'));
  const { calls, gate, open } = createFakeDevices();
  const options = { dataDir, openAndroidDevice: open, harnesses: [], verifyReplays: 1 as const };
  const engine = await startEngine(options);
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const { rpc } = engine;
  const { id: sessionId } = await rpc('android.launch', launch);
  while (!(await rpc('session.get', { id: sessionId })).endedAt) await sleep(5);
  const readFinding = async () => (await rpc('session.get', { id: sessionId })).findings[0]!;
  const finding = await readFinding();
  assert.equal(finding.verification, 'Verified');
  return { ...engine, options, calls, gate, finding, readFinding, sessionId, id: finding.id };
}

test('the time for replays grows with the journey', () => {
  const minutes = (actions: number, attempts: number) => replayLimitMs(actions, attempts) / 60_000;
  assert.ok(minutes(1, 1) < 15);
  // 50 s for each action, and 80 s to start and to watch the end.
  assert.ok(replayLimitMs(1, 3, true) > replayLimitMs(1, 3));
  assert.ok(minutes(50, 3) > (3 * (50 * 50 + 80)) / 60);
});

test('only a complete replay without the bug passes', () => {
  const statusOf = (completed: number, reproduced: number, note: string | null, hasPassed = false) =>
    androidCheckStatus({ replays: { planned: 1, completed, reproduced }, verificationNote: note }, hasPassed);
  assert.equal(statusOf(1, 0, null), 'Passed');
  assert.equal(statusOf(1, 1, null), 'Bug present');
  assert.equal(statusOf(1, 1, null, true), 'Returned');
  assert.equal(statusOf(0, 0, null, true), 'Needs review');
  assert.equal(statusOf(1, 0, 'Attempt 1 was inconclusive'), 'Needs review');
  assert.equal(
    androidCheckStatus({ replays: { planned: 0, completed: 0, reproduced: 0 }, verificationNote: null }, false),
    'Needs review',
  );
});

test('a saved check keeps the verdict and the digest of each build, and leaves the bug as it was', async (context) => {
  const { rpc, calls, finding, readFinding, id, options } = await setup(context);
  await assert.rejects(rpc('android.regression', { id, apk: FIXED }), /no longer saved/);
  await assert.rejects(rpc('regression.save', { id, expectedText: '2' }), /exact text/);
  assert.equal(calls.opens, 1);
  await rpc('regression.save', { id, expectedText: '1' });
  await assert.rejects(rpc('regression.run', { id }), /APK/);
  assert.equal(calls.opens, 1);

  const expectRun = async (apk: string, status: string, digest: string) => {
    const resetsBefore = calls.resets;
    const { regression } = await rpc('android.regression', { id, apk });
    assert.ok(regression?.lastRun);
    assert.equal(regression.lastRun.status, status);
    assert.equal(regression.lastRun.buildDigest, digest);
    assert.equal(calls.resets, resetsBefore + 1, 'one attempt per check');
    return { passedAt: regression.passedAt, note: regression.lastRun.note };
  };
  await expectRun(BROKEN, 'Bug present', 'digest of broken');
  const passedAt = (await expectRun(FIXED, 'Passed', 'digest of fixed')).passedAt;
  assert.ok(passedAt);
  // A comparison stays transient, also beside a saved check.
  const saved = await readFinding();
  await rpc('android.verify', { id, apk: BROKEN });
  assert.deepEqual(await readFinding(), saved);

  const drifted = await expectRun(DRIFTED, 'Needs review', 'digest of drifted');
  assert.match(drifted.note, /neither/);
  assert.equal(drifted.passedAt, passedAt);
  const failed = await expectRun(FAILING, 'Needs review', 'digest of failing');
  assert.match(failed.note, /Could not start the APK/);
  await expectRun(BROKEN, 'Returned', 'digest of broken');

  const { regression, wasVerified, ...bug } = await readFinding();
  assert.ok(regression && wasVerified);
  const { wasVerified: _, ...original } = finding;
  assert.deepEqual(bug, original);
  assert.equal(calls.closes, calls.opens);
  for (const file of ['probe.db', 'probe.db-wal'])
    assert.ok(!readFileSync(join(options.dataDir, file)).includes('/private/'), file);

  const removed = await rpc('regression.save', { id, expectedText: null });
  assert.equal(removed.regression, undefined);
});

test('a refused build leaves the last result alone', async (context) => {
  const { rpc, readFinding, calls, id } = await setup(context);
  await rpc('regression.save', { id, expectedText: '1' });
  await rpc('android.regression', { id, apk: FIXED });
  const before = await readFinding();
  await assert.rejects(rpc('android.regression', { id, apk: 'relative.apk' }), /local .apk/);
  assert.equal(calls.opens, 2);
  await assert.rejects(rpc('android.regression', { id, apk: OTHER_SIGNER }), /same Android package/);
  assert.deepEqual(await readFinding(), before);
  assert.equal(calls.closes, calls.opens);
});

test('a check that runs cannot be changed, repeated or share the emulator', async (context) => {
  const { rpc, gate, id, sessionId, readFinding, close, options } = await setup(context);
  await rpc('regression.save', { id, expectedText: '1' });
  let opening = Promise.withResolvers<void>();
  gate.opening = opening.promise;
  const running = rpc('android.regression', { id, apk: FIXED });
  await assert.rejects(rpc('android.regression', { id, apk: FIXED }), /already running/);
  await assert.rejects(rpc('regression.save', { id, expectedText: null }), /already running/);
  await assert.rejects(rpc('android.verify', { id, apk: FIXED }), /using the emulator/);
  await assert.rejects(rpc('android.launch', launch), /using the emulator/);
  await assert.rejects(rpc('session.remove', { id: sessionId }), /regression checks/);
  opening.resolve();
  assert.equal((await running).regression?.lastRun?.status, 'Passed');

  const before = await readFinding();
  opening = Promise.withResolvers<void>();
  gate.opening = opening.promise;
  const interrupted = assert.rejects(rpc('android.regression', { id, apk: BROKEN }), /abort/i);
  const closing = close();
  opening.resolve();
  await Promise.all([interrupted, closing]);
  const next = await startEngine(options);
  context.after(() => next.close());
  assert.deepEqual((await next.rpc('session.get', { id: sessionId })).findings[0], before);
});
