import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidLaunchInput } from '@probe/contract';
import type { OpenAndroidDevice } from '../src/android/device.ts';
import { controlsShowing } from '../src/android/journey/find-control.ts';
import { isReworded } from '../src/android/journey/reworded.ts';
import { digestStart } from '../src/android/journey/start-screen.ts';
import { withServerReset } from '../src/android/server-reset.ts';
import { systemClock } from '../src/android/journey/settle.ts';
import { startEngine } from '../src/engine/start-engine.ts';

/** An app whose items are in a file, as on a server: clearing the app does not clear them. Each tap adds two. */
async function setup(context: TestContext) {
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
  const folder = mkdtempSync(join(tmpdir(), 'android-server-'));
  const data = join(folder, 'items');
  writeFileSync(data, '0');
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const state = { digest: 'd' };
  const read = async () => {
    const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
    const total = `Total: ${readFileSync(data, 'utf8')} items`;
    return {
      nodes: [
        { ...node, id: 'dev.shop:id/add', text: 'Add' },
        { ...node, id: '', text: total },
      ],
    };
  };
  const openAndroidDevice: OpenAndroidDevice = async () => ({
    build: { packageName: 'dev.shop', signer: 'a', digest: state.digest },
    read,
    reset: read,
    act: async () => writeFileSync(data, String(Number(readFileSync(data, 'utf8')) + 2)),
    close: async () => {},
  });
  const { rpc, close } = await startEngine({
    dataDir: join(folder, 'data'),
    openAndroidDevice,
    verifyReplays: 1,
    harnesses: [],
  });
  context.after(async () => {
    await close();
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const run = async (input: Partial<AndroidLaunchInput> = {}) => {
    const { id } = await rpc('android.launch', {
      apk: '/shop.apk',
      localPorts: [(server.address() as { port: number }).port],
      instructions: '',
      maxMinutes: 5,
      journey: { actions: [{ kind: 'tap', target: 'Add' }], check: { target: '1 items', expected: '1 items' } },
      ...input,
    });
    for (;;) {
      const session = await rpc('session.get', { id });
      if (session.endedAt) return session;
      await sleep(20);
    }
  };
  return { rpc, run, data, folder, state };
}

test('a replay that meets what earlier runs left on the server gives no verdict', async (context) => {
  const { rpc, run, state } = await setup(context);
  const [finding] = (await run()).findings;
  assert.equal(finding!.verification, 'Verification error');
  assert.match(finding!.verificationNote!, /another first screen.*reset command/);
  // Another build may start with another screen, so there it is the check that decides.
  state.digest = 'e';
  assert.equal((await rpc('android.verify', { id: finding!.id, apk: '/shop.apk' })).verification, 'Verified');
});

test('a reset command gives every start the same data, in the run, its replays and comparisons', async (context) => {
  const { rpc, run, data, folder } = await setup(context);
  const log = join(folder, 'resets');
  const resetCommand = `printf 0 > '${data}'; echo reset >> '${log}'`;
  const session = await run({ resetCommand });
  const [finding] = session.findings;
  assert.equal(finding!.verification, 'Verified', finding!.verificationNote ?? '');
  assert.equal(session.androidResetCommand, resetCommand);
  assert.equal((await rpc('android.verify', { id: finding!.id, apk: '/shop.apk' })).verification, 'Verified');
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 3);
});

test('a reset command that fails ends the run and says why', async (context) => {
  const { run, folder } = await setup(context);
  const session = await run({ resetCommand: `echo 'no such database' >&2; exit 3; touch '${folder}/never'` });
  assert.equal(session.endReason, 'error');
  assert.match(session.testers[0]!.statusReason!, /resets the server failed: no such database/);
  assert.ok(!existsSync(join(folder, 'never')));
});

test('a text is only reworded when all of it is there', () => {
  const box = { x: 0, y: 0, w: 10, h: 10 };
  const screenOf = (...texts: string[]) => ({
    nodes: texts.map((text) => ({ id: '', text, description: '', box, enabled: true, clickable: false })),
  });
  const status = 'Current Status 1 Total Days 100.0% Success Rate 1 Current Streak';
  assert.ok(isReworded(screenOf(status), 'Total Days 1 100.0% Success Rate'));
  assert.ok(isReworded(screenOf('Total Days', '1', '100.0%', 'Success Rate'), 'Total Days 1 100.0% Success Rate'));
  assert.ok(isReworded(screenOf('Save entry'), 'SAVE ENTRY'));
  assert.ok(!isReworded(screenOf(status), 'Total Days 2 100.0% Success Rate'));
  assert.ok(!isReworded(screenOf('Items: 1', '2'), '2 items'), 'by chance');
  assert.ok(!isReworded(screenOf('Total: $0.00'), 'Total: $15.99'));
  assert.ok(!isReworded(screenOf('1 task'), '1 1 task'));
});

test('the app is stopped before its server is reset, and nothing of the command stays behind', async (context) => {
  const steps: string[] = [];
  const folder = mkdtempSync(join(tmpdir(), 'android-reset-'));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const log = join(folder, 'log');
  const screen = { nodes: [] };
  const device = {
    build: { packageName: 'a', signer: 'a', digest: 'a' },
    stopApp: async () => void steps.push('stop'),
    reset: async () => (steps.push(readFileSync(log, 'utf8').trim()), screen),
    read: async () => screen,
    act: async () => {},
    close: async () => void steps.push('close'),
  };
  await withServerReset(device, `echo cleared > '${log}'`, new AbortController().signal).reset();
  assert.deepEqual(steps, ['stop', 'cleared']);
  const stopped = new AbortController();
  const slow = withServerReset(device, `echo $$ > '${log}'; sleep 30`, stopped.signal);
  const resetting = assert.rejects(slow.reset(), /over/);
  while (!/^\d+$/m.test(readFileSync(log, 'utf8'))) await sleep(10);
  const pid = Number(readFileSync(log, 'utf8'));
  stopped.abort(Error('over'));
  await slow.close();
  await resetting;
  assert.throws(() => process.kill(pid, 0), 'closing waits for the end of the command');
  await assert.rejects(slow.reset(), /over/);
});

test('a first screen counts with its switches and its order, not only its words', () => {
  const node = (text: string, y: number, isChecked?: boolean) => ({
    id: '',
    text,
    description: '',
    box: { x: 0, y, w: 9, h: 9 },
    enabled: true,
    clickable: true,
    ...(isChecked === undefined ? {} : { isChecked }),
  });
  const digest = digestStart({ nodes: [node('Milk', 0, false), node('Eggs', 10)] });
  assert.equal(digestStart({ nodes: [node('Eggs', 10), node('Milk', 0, false)] }), digest);
  assert.notEqual(digestStart({ nodes: [node('Milk', 0, true), node('Eggs', 10)] }), digest);
  assert.notEqual(digestStart({ nodes: [node('Milk', 10, false), node('Eggs', 0)] }), digest);
});

test('a reset command needs a server, and holds no secret', async (context) => {
  const { run } = await setup(context);
  await assert.rejects(run({ resetCommand: 'true', localPorts: undefined }), /Name the port/);
  await assert.rejects(run({ resetCommand: 'reset --password: hunter2secret' }), /Keep passwords/);
});

test('words count wherever a person can read them, but not inside a longer word or number', () => {
  const isShown = (text: string, shown: string) => {
    const box = { x: 0, y: 0, w: 10, h: 10 };
    const node = { id: '', text, description: '', box, enabled: true, clickable: false };
    return controlsShowing({ nodes: [node] }, shown).length === 1;
  };
  for (const [text, shown] of [
    ['Yearly cost: $311.88', '$311.88'],
    ['Milk', 'Milk'],
    ['2 tasks left.', '2 tasks'],
    ['It costs 5.', '5'],
    ['US$311.88', '$311.88'],
    ['Total ($10.00)', '$10.00'],
    ['3 of 5', '5'],
  ] as const)
    assert.ok(isShown(text, shown), `${shown} in ${text}`);
  for (const [text, shown] of [
    ['12 tasks', '2 tasks'],
    ['$311.88', '$311.8'],
    ['$1,250.00', '250.00'],
    ['15.99', '15'],
    ['Milkshake', 'Milk'],
    ['milk', 'Milk'],
    ['-$10.00', '$10.00'],
    ['5%', '5'],
    ['5 %', '5'],
    ['2/5', '5'],
    ['$5', '5'],
    ['test_user', 'test'],
    ['cafe\u0301', 'cafe'],
    ['10:30', '10'],
  ] as const)
    assert.ok(!isShown(text, shown), `${shown} in ${text}`);
});
