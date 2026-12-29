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
  assert.match(finding!.verificationNote!, /other data.*Name a command that resets it/);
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
  assert.match(session.testers[0]!.statusReason!, /resets the server failed/);
  assert.ok(!existsSync(join(folder, 'never')));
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
  ] as const)
    assert.ok(isShown(text, shown), `${shown} in ${text}`);
  for (const [text, shown] of [
    ['12 tasks', '2 tasks'],
    ['$311.88', '$311.8'],
    ['$1,250.00', '250.00'],
    ['15.99', '15'],
    ['Milkshake', 'Milk'],
    ['milk', 'Milk'],
  ] as const)
    assert.ok(!isShown(text, shown), `${shown} in ${text}`);
});
