import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidAction } from '@probe/contract';
import type { AndroidNode, OpenAndroidDevice } from '../src/android/device.ts';
import { systemClock } from '../src/android/journey/settle.ts';
import { startEngine } from '../src/engine/start-engine.ts';
import { createScriptedHarness, SCRIPTED_MODEL_REF, type TesterScript } from '../src/testing/scripted-harness.ts';

/** A to-do list that saves tasks without their title, counts them twice, and loses the app on "Crash". */
function createTodoApp() {
  const calls = { resets: 0, actions: [] as AndroidAction[] };
  let [title, count, hasCrashed] = ['', 0, false];
  const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
  const read = async () => {
    if (hasCrashed) throw Error('The app closed or crashed');
    const nodes: AndroidNode[] = [
      { ...node, id: 'dev.todo:id/title', text: title || 'Title' },
      { ...node, id: 'dev.todo:id/save', text: 'Save' },
      { ...node, id: 'dev.todo:id/count', text: `${count} tasks` },
      { ...node, id: '', text: 'Decoration' },
      { ...node, id: '', text: 'Crash' },
    ];
    return { nodes };
  };
  const open: OpenAndroidDevice = async () => ({
    build: { packageName: 'dev.todo', signer: 'a', digest: 'd' },
    read,
    async reset() {
      calls.resets++;
      [title, count, hasCrashed] = ['', 0, false];
      return read();
    },
    async act(action) {
      calls.actions.push(action);
      if (action.kind === 'type') title = action.text;
      if (action.kind !== 'tap') return;
      if (action.target === 'Crash') hasCrashed = true;
      if (action.target === 'Save') [title, count] = ['', count + 2];
    },
    async close() {},
  });
  return { open, calls };
}

async function explore(context: TestContext, script: TesterScript) {
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'android-exploring-'));
  const { open, calls } = createTodoApp();
  const engine = await startEngine({
    dataDir,
    openAndroidDevice: open,
    verifyReplays: 1,
    harnesses: [createScriptedHarness(script)],
  });
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const launch = { apk: '/todo.apk', instructions: 'Add a task', maxMinutes: 5, modelRef: SCRIPTED_MODEL_REF };
  const { id } = await engine.rpc('android.launch', launch);
  for (let attempt = 0; attempt < 400; attempt++) {
    const session = await engine.rpc('session.get', { id });
    if (session.endedAt) return { session, calls };
    await sleep(20);
  }
  throw Error('The run never ended');
}

test('one run types, reports several bugs and replays each from its own clean start', async (context) => {
  const { session, calls } = await explore(context, async (call) => {
    await call('type', { target: 'id/title', text: 'Buy milk' });
    await call('tap', { target: 'Save' });
    const reported = await call('check_visible', { text: 'Buy milk', title: 'A saved task has no title' });
    assert.match(reported, /recorded.*started again/s);
    assert.match(reported, /0 tasks/);
    await call('tap', { target: 'Save' });
    assert.match(await call('check_text', { target: '2 tasks', expected: '1 tasks' }), /by its id/);
    assert.match(await call('check_text', { target: 'id/count', expected: '1 tasks' }), /recorded/);
    await call('finish');
  });
  assert.equal(session.endReason, 'completed', session.testers[0]?.statusReason ?? '');
  assert.equal(session.bugCount, 2);
  const [first, second] = session.findings.toSorted((one, two) => one.label.localeCompare(two.label));
  assert.deepEqual([first!.label, first!.title, first!.verification], ['F1', 'A saved task has no title', 'Verified']);
  assert.equal(first!.actual, 'Not on the screen');
  assert.deepEqual(first!.android!.actions, [
    { kind: 'type', target: 'id/title', text: 'Buy milk' },
    { kind: 'tap', target: 'Save' },
  ]);
  assert.deepEqual([second!.label, second!.verification], ['F2', 'Verified']);
  assert.deepEqual(second!.android!.actions, [{ kind: 'tap', target: 'Save' }]);
  assert.equal(session.events.filter(({ verb }) => verb === 'open').length, 3);
  assert.equal(calls.resets, 5);
});

test('mistakes are explained, and only an unknown state starts the app again', async (context) => {
  const { session, calls } = await explore(context, async (call) => {
    await call('tap', { target: 'Save' });
    assert.match(await call('tap', { target: 'Nowhere' }), /Nothing was done.*Nowhere/s);
    await assert.rejects(call('type', { target: 'id/title', text: 'Käse' }), /accents/);
    assert.match(await call('tap', { target: 'Decoration' }), /no visible effect.*2 tasks/s);
    assert.match(await call('tap', { target: 'Crash' }), /crashed.*started again.*0 tasks/s);
    await call('tap', { target: 'Save' });
    assert.match(await call('check_text', { target: 'id/count', expected: '2 tasks' }), /matched/);
    await call('finish');
  });
  assert.equal(session.endReason, 'completed', session.testers[0]?.statusReason ?? '');
  assert.equal(session.findings.length, 0);
  assert.equal(calls.resets, 2);
  assert.deepEqual(
    session.events.filter(({ ok }) => !ok).map(({ target }) => target),
    ['Nowhere', 'Decoration', 'Crash'],
  );
  assert.deepEqual(
    session.events.map(({ verb }) => verb),
    ['open', 'tap', 'tap', 'tap', 'tap', 'open', 'tap', 'check'],
  );
});

test('an app that never recovers ends the run', async (context) => {
  const { session } = await explore(context, async (call) => {
    let answer = '';
    for (let attempt = 0; attempt < 12 && !/ended|safely/.test(answer); attempt++)
      answer = await call('tap', { target: 'Crash' });
  });
  assert.equal(session.endReason, 'error');
});

test('a token limit ends exploring, and what was found is still replayed', async (context) => {
  const { session } = await explore(context, async (call, { onUsage }) => {
    await call('tap', { target: 'Save' });
    await call('check_text', { target: 'id/count', expected: '1 tasks' });
    onUsage({ inputTokens: 20_000_000, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 });
    assert.match(await call('tap', { target: 'Save' }), /ended/);
  });
  assert.equal(session.endReason, 'token-limit');
  assert.equal(session.findings[0]!.verification, 'Verified');
});
