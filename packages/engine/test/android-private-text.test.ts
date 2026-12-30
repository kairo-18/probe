import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidAction, AndroidLaunchInput, SessionSummary } from '@probe/contract';
import { describeScreen as describeWrapped } from '../src/android/describe-screen.ts';
import type { AndroidNode, OpenAndroidDevice } from '../src/android/device.ts';
import { keepAppOnly } from '../src/android/driver/screen-picture.ts';
import { readElements, toNodes } from '../src/android/driver/view-tree.ts';
import { PrivateScreen } from '../src/android/driver/private-controls.ts';
import { checkText, tap } from '../src/android/inputs.ts';
import { normalize } from '../src/android/driver/visible-text.ts';
import { guardFor } from '../src/android/guarded-controls.ts';
import { controlsShowing } from '../src/android/journey/shown-words.ts';
import { AndroidRunner } from '../src/android/journey/run.ts';
import { systemClock } from '../src/android/journey/settle.ts';
import { digestStart } from '../src/android/journey/start-screen.ts';
import { startEngine } from '../src/engine/start-engine.ts';
import { isForbiddenDestructiveControl } from '../src/safety/destructive-controls.ts';

/** Without the random mark around it, which can hold any digits. */
const describeScreen = (screen: Parameters<typeof describeWrapped>[0]) =>
  describeWrapped(screen).replaceAll(/untrusted-\w+/g, '');

interface Shape {
  text?: string;
  description?: string;
  box?: [number, number, number, number];
  inner?: string;
}

const describe = ({ text = '', description = '', box = [0, 0, 200, 60], inner = '' }: Shape) =>
  `<node package="a" password="false" enabled="true" bounds="[${box[0]},${box[1]}][${box[2]},${box[3]}]" text="${text}" content-desc="${description}" resource-id="">${inner}</node>`;
const readAs = (account: string | undefined, ...shapes: Shape[]) =>
  toNodes(readElements(`<?xml version="1.0"?><hierarchy>${shapes.map(describe).join('')}</hierarchy>`, 'a'), account);
const read = (...shapes: Shape[]) => readAs(undefined, ...shapes);

// ---------- hiding ----------

const shownTexts = ({ nodes }: ReturnType<typeof read>) => nodes.map(({ text, description }) => text || description);
const inside = (...texts: string[]) => texts.map((text) => describe({ text })).join('');

test('a screen with a password or card number is not read at all', () => {
  for (const shape of [
    { text: 'password: secret123' },
    { text: 'Password:&#10;pepper123' },
    { text: 'orchid984', description: 'Password: orchid984' },
    { text: 'peppers987', description: 'Password:' },
    { text: 'Password:', description: 'peppers987' },
    { text: 'Visa 4012-8888-', description: '8888-1881' },
    { description: 'Password: pepper123', inner: inside('Password:', 'pepper123') },
    { description: 'Password: correct horse and battery staple', inner: inside('battery staple') },
    { text: `${'word '.repeat(1000)}password: &quot;blue moon&quot;` },
    { text: '4012 8888 8888 1881' },
    { text: 'x'.repeat(20_001) },
  ])
    for (const account of [undefined, 'orchid984', 'word'])
      assert.throws(() => readAs(account, shape), PrivateScreen, JSON.stringify(shape).slice(0, 80));
  for (const text of ['Forgot your password?', '12345674', '2026-12-30'])
    assert.deepEqual(shownTexts(read({ text, description: text })), [text]);
});

test('a private control is hidden as a whole, with everything inside it', () => {
  for (const text of [
    'ava@example.test',
    '@ana@social.example',
    'alison@&#10;example.test',
    '4111-&#10;1111-&#10;1111-&#10;1111',
    '1234 5678 9012 3456',
    'ava@example.test/peppers987',
    'maria@mañana.es',
    'maria@mañana.es'.normalize('NFD'),
    '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    `key ${'a1'.repeat(20)}`,
    `${'word '.repeat(3000)}ava@example.test`,
  ]) {
    const screen = read(
      { description: text, inner: inside('Ava', 'ava', 'example.test', '1111', 'peppers987') },
      { text: 'example.test', box: [9, 9, 90, 30] },
      { text: 'Inbox', box: [0, 100, 200, 160] },
    );
    assert.deepEqual(new Set(shownTexts(screen)), new Set(['[private text]', 'Inbox']), text.slice(0, 40));
    assert.equal(shownTexts(screen).filter((shown) => shown === 'Inbox').length, 1);
    assert.doesNotMatch(describeScreen(screen), /ava|example|1111|pepper|a1a1/i);
    assert.equal(screen.hidden.length, screen.nodes.length - 1);
  }
});

test('icons and other invisible characters are nothing private', () => {
  for (const text of [
    '\u{e8b8} Settings \u{e5cc} Theme',
    ' \u200b a \u200b\u200b b ',
    '\u{f0001}',
    'e\u0301 \u202e x',
  ]) {
    const { nodes, hidden } = read({ text, inner: inside('Theme') });
    assert.ok(!nodes.some((one) => one.text.includes('private')), JSON.stringify(text));
    assert.deepEqual(hidden, []);
    assert.equal(normalize(normalize(text)), normalize(text));
  }
});

test('an ID that looks like a token is left out, and hides nothing', () => {
  const page = describe({ inner: inside('Settings', 'Theme') }).replace(
    'resource-id=""',
    'resource-id="3f2504e0-4f89-11d3-9a0c-0305e82c3301"',
  );
  const { nodes, hidden } = toNodes(readElements(`<?xml version="1.0"?><hierarchy>${page}</hierarchy>`, 'a'));
  assert.deepEqual(
    nodes.map(({ id, text }) => [id, text]),
    [
      ['', 'Settings'],
      ['', 'Theme'],
    ],
  );
  assert.deepEqual(hidden, []);
});

test('the saved account is a label, and nothing private beside it or in pieces is shown', () => {
  const account = 'alice@example.test';
  assert.deepEqual(shownTexts(readAs(account, { text: `Hi ${account}` })), ['Hi [account]']);
  for (const text of [
    `${account}/peppers987`,
    `Email:${account}/peppers987`,
    `${account} : peppers987`,
    `${account} pepper9`,
  ])
    assert.deepEqual(shownTexts(readAs(account, { text })), ['[private text]'], text);
  for (const text of [`Email: ${account}`, `2 lists of ${account} (personal)`, `${account}, ${account}`])
    assert.match(shownTexts(readAs(account, { text }))[0]!, /\[account\]/, text);
  assert.deepEqual(shownTexts(readAs(account, { text: account, description: '/ orchid723' })), ['[private text]']);
  assert.deepEqual(shownTexts(readAs(account, { text: account, description: account })), ['[account]']);
  const short = readAs('Alex', { text: 'Hello Alex', inner: inside('Al', 'ex', 'Alex Al', 'Log') });
  assert.deepEqual(shownTexts(short), ['Hello [account]', '[private text]', '[private text]', '[private text]', 'Log']);
  const longer = inside('Hello alice', '@example.test (personal)', 'personal');
  assert.deepEqual(shownTexts(readAs(account, { text: `Hello ${account} (personal)`, inner: longer })), [
    'Hello [account] (personal)',
    '[private text]',
    '[private text]',
    'personal',
  ]);
  const pieces = readAs(account, {
    description: `Hi ${account}`,
    inner: inside('Hi', 'alice', '@example.test', 'Edit'),
  });
  assert.deepEqual(shownTexts(pieces), ['Hi [account]', 'Hi', '[private text]', '[private text]', 'Edit']);
});

test('the place of a private text leaves the picture', () => {
  const capture = Buffer.alloc(16 + 200 * 60 * 4, 255);
  for (const [index, value] of [200, 60, 1].entries()) capture.writeUInt32LE(value, index * 4);
  const front = { visible: [], focused: { packageName: 'a' } } as unknown as Parameters<typeof keepAppOnly>[1];
  const firstPixel = (shape: Shape, account?: string) =>
    keepAppOnly([capture, capture], front, readAs(account, shape).hidden)?.pixels[0];
  assert.equal(firstPixel({ text: 'alison@&#10;example.test' }), 0);
  assert.equal(firstPixel({ text: `${'word '.repeat(1500)}ava@example.test` }), 0);
  assert.equal(firstPixel({ text: 'Hello Ana' }, 'Ana'), 0);
  assert.equal(firstPixel({ text: 'Hello' }), 255);
  // Nobody knows where it is, so there is no picture at all.
  assert.equal(firstPixel({ text: 'ava@example.test', box: [0, 0, 0, 0] }), undefined);
});

test('long texts and many private controls are read in time', () => {
  const startedAt = performance.now();
  for (const unit of ['a', 'a.', '1 ', 'eyJ-', 'a@', '@', 'a@b/', 'pin ', '1-', '    ', '&#10; '])
    try {
      read({ text: unit.repeat(19_000 / unit.length) });
    } catch (error) {
      assert.ok(error instanceof PrivateScreen);
    }
  read(...Array.from({ length: 2000 }, (_, row): Shape => ({ text: 'a@b.test', box: [0, row, 9, row + 1] })));
  const nested = Array.from({ length: 500 }).reduce<string>((inner) => describe({ text: 'a@b.test', inner }), '');
  readElements(`<?xml version="1.0"?><hierarchy>${nested}</hierarchy>`, 'a');
  const tookMs = performance.now() - startedAt;
  assert.ok(tookMs < 1500, `${tookMs} ms`);
});

// ---------- verdicts ----------

test('a hidden text is no other text, and nobody calls its words missing', () => {
  const [ana, ben] = ['ana@example.test', 'ben@example.test'].map((text) => read({ text: `Sent to ${text} today` }));
  assert.notEqual(digestStart(ana!), digestStart(ben!));
  assert.equal(digestStart(ana!), digestStart(read({ text: 'Sent to ana@example.test today' })));
  for (const words of ['ana', 'Sent to', 'to ana@example', 'example.test today'])
    assert.throws(() => controlsShowing(ana!, words), /cannot tell/, words);
  for (const words of ['email', 'private text', 'private', 'Order placed', 'today ana'])
    assert.equal(controlsShowing(ana!, words).length, 0, words);
  // An app that shows such a label itself hides nothing.
  assert.equal(controlsShowing(read({ text: 'No private text here' }), 'private text').length, 1);
  const alice = readAs('Alice', { text: 'Welcome Alice' });
  assert.equal(controlsShowing(alice, 'Welcome').length, 1);
  assert.equal(controlsShowing(alice, 'account').length, 0);
  assert.throws(() => controlsShowing(alice, 'Welcome Alice'), /cannot tell/);
  assert.ok(tap.safeParse({ target: 'Welcome [account]' }).success);
  for (const expected of ['Welcome [account]', '[private text]'])
    assert.ok(!checkText.safeParse({ target: 'id/title', expected }).success, expected);
});

test('a tester cannot name a control by a text that is hidden', () => {
  for (const target of ['[private text]', '[private text] [1 of 2]', 'button beside [private text]'])
    assert.ok(!tap.safeParse({ target }).success, target);
  const rows = read({ text: 'a@b.test' }, { text: 'c@d.test', box: [0, 100, 200, 160] });
  assert.doesNotMatch(describeScreen(rows), /"name"/);
});

const node = { id: 'a:id/status', description: '', enabled: true, clickable: true, box: { x: 2, y: 4, w: 30, h: 12 } };

async function setup(context: TestContext, showAt: (start: number, step: number) => string | AndroidNode[]) {
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
  let [starts, step] = [0, 0];
  const done: AndroidAction[] = [];
  const show = async () => {
    const shown = showAt(starts, step);
    return {
      nodes:
        typeof shown === 'string'
          ? read({ text: shown }).nodes.map((one) => ({ ...node, ...one, id: node.id, clickable: true }))
          : shown,
    };
  };
  const openAndroidDevice: OpenAndroidDevice = async () => ({
    build: { packageName: 'a', signer: 'a', digest: 'd' },
    read: show,
    reset: () => (starts++, (step = 0), show()),
    act: async (action) => {
      done.push(action);
      step++;
    },
    close: async () => {},
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'android-private-'));
  const engine = await startEngine({ dataDir, openAndroidDevice, harnesses: [], verifyReplays: 1 });
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const run = async (check: NonNullable<AndroidLaunchInput['journey']>['check']) => {
    const { id } = await engine.rpc('android.launch', {
      apk: '/a.apk',
      instructions: '',
      maxMinutes: 5,
      hasInternet: true,
      journey: { actions: [{ kind: 'tap', target: 'id/status' }], check },
    });
    while (!(await engine.rpc('session.get', { id })).endedAt) await sleep(5);
    return engine.rpc('session.get', { id });
  };
  return { run, done, openAndroidDevice };
}

test('a private result is no bug: another address would look the same', async (context) => {
  const { run } = await setup(context, (start, step) => (step ? `user${start}@example.test` : 'Start'));
  const session = await run({ target: 'id/status', expected: 'Delivered' });
  assert.equal(session.findings.length, 0);
  assert.match(session.testers[0]!.statusReason!, /hides a private text/);
});

test('a first screen with another address gives no verdict', async (context) => {
  const { run } = await setup(context, (start, step) => (step ? 'Wrong' : `user${start}@example.test`));
  const [finding] = (await run({ target: 'id/status', expected: 'Delivered' })).findings;
  assert.equal(finding!.verification, 'Verification error');
  assert.match(finding!.verificationNote!, /another first screen/);
});

test('words far down in a long text are found', async (context) => {
  const { run } = await setup(context, (_, step) => (step ? `${'word '.repeat(3000)}Delivered` : 'Start'));
  assert.equal((await run({ target: 'Delivered', expected: 'Delivered' })).findings.length, 0);
});

test('the name of the account is never compared as its label', async (context) => {
  const alice = readAs('Alice', { text: 'Hello Alice' }).nodes.map((one) => ({ ...node, ...one, id: node.id }));
  const { openAndroidDevice } = await setup(context, () => alice.map((one) => ({ ...one, clickable: true })));
  const { signal } = new AbortController();
  const runner = new AndroidRunner(await openAndroidDevice('/a.apk', signal), signal, async () => {});
  await runner.reset();
  assert.throws(() => runner.check({ target: 'id/status', expected: 'Hello Alice' }), /cannot tell/);
});

test('a control that was hidden before the last step may have said the same', async (context) => {
  const status = { ...node, id: '', text: 'Delivered', description: 'Status' };
  const hidden = { ...status, text: '[private text]', description: '', hiddenText: 'Delivered Status' };
  const { openAndroidDevice } = await setup(context, (_, step) => [
    step ? status : hidden,
    { ...node, id: 'a:id/open', text: step ? 'Close' : 'Open', box: { x: 2, y: 90, w: 30, h: 12 } },
  ]);
  const { signal } = new AbortController();
  const runner = new AndroidRunner(await openAndroidDevice('/a.apk', signal), signal, async () => {});
  const journey = {
    actions: [{ kind: 'tap', target: 'id/open' } as const],
    check: { target: 'Status', expected: 'Delivered' },
  };
  const outcome = await runner.replay(journey, 'Wrong', 1);
  assert.equal(outcome.completed, 0);
  assert.match(outcome.note!, /cannot tell/);
});

test('words that were hidden before the last step are no proof that the step brought them', async (context) => {
  let isBroken = true;
  const { openAndroidDevice } = await setup(context, (_, step) => {
    if (!step) return 'Delivered to ana@example.test';
    return isBroken ? 'Wrong' : 'Delivered';
  });
  const { signal } = new AbortController();
  const runner = new AndroidRunner(await openAndroidDevice('/a.apk', signal), signal, async () => {});
  const check = { target: 'Delivered', expected: 'Delivered' };
  const journey = { actions: [{ kind: 'tap', target: 'id/status' } as const], check };
  isBroken = false;
  assert.equal((await runner.replay(journey, 'Not on the screen', 1)).completed, 0);
});

// ---------- guarded controls ----------

const online = { androidHasInternet: true, instructions: 'Explore' } as SessionSummary;
const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const control = (values: Partial<AndroidNode>): AndroidNode => ({ ...node, id: '', text: '', ...values });

test('a tester online cannot reach a button that deletes, whatever the tool and name', () => {
  const nodes = [
    control({ text: 'Delete', box: box(0, 0, 100, 50) }),
    control({ id: 'a:id/btnDeleteAll', box: box(0, 100, 100, 50) }),
    control({ id: 'a:id/action', box: box(0, 200, 100, 50) }),
    control({ text: 'Delete', clickable: false, box: box(10, 210, 50, 20) }),
    control({ description: 'Delete account', box: box(0, 300, 100, 50) }),
    control({ text: 'Account', clickable: false, box: box(10, 310, 50, 20) }),
    control({ id: 'a:id/reason', description: 'Why delete', isField: true, box: box(0, 400, 100, 50) }),
    control({ text: 'Milk', box: box(0, 500, 100, 50) }),
    control({ id: 'a:id/more', description: 'Actions', box: box(0, 600, 100, 50) }),
    control({ text: 'Delete account', clickable: false, box: box(10, 610, 80, 20) }),
    control({
      id: 'a:id/hidden',
      text: '[private text]',
      hiddenText: 'Delete bob@example.test',
      box: box(0, 700, 100, 50),
    }),
    control({ id: 'a:id/outer', box: box(0, 800, 100, 50) }),
    control({ text: 'Erase', box: box(30, 810, 40, 30) }),
    control({ id: 'a:id/same', box: box(0, 1000, 100, 50) }),
    control({ text: 'Delete', box: box(0, 1000, 100, 50) }),
    control({ id: 'a:id/search', isField: true, box: box(0, 1100, 300, 50) }),
    control({ text: 'Erase', box: box(140, 1110, 30, 30) }),
    control({ id: 'a:id/row', text: 'Bread', box: box(0, 900, 300, 50) }),
    control({ description: 'Wipe', box: box(260, 910, 30, 30) }),
  ];
  const refuses = (action: AndroidAction, session = online) => {
    try {
      guardFor(session)?.(action, { nodes });
      return false;
    } catch {
      return true;
    }
  };
  for (const target of [
    'Delete [1 of 3]',
    'id/btnDeleteAll',
    'id/action',
    'Account',
    'Actions',
    'Delete account [2 of 2]',
    'id/hidden',
    'id/outer',
    'id/same',
  ])
    for (const kind of ['tap', 'hold'] as const) assert.ok(refuses({ kind, target }), `${kind} ${target}`);
  assert.ok(refuses({ kind: 'type', target: 'id/btnDeleteAll', text: 'x' }));
  assert.ok(refuses({ kind: 'type', target: 'id/search', text: 'x' }));
  assert.ok(!refuses({ kind: 'type', target: 'id/reason', text: 'x' }));
  // A small button at the end of a row is not what a tap on the row reaches.
  for (const target of ['Milk', 'Bread']) assert.ok(!refuses({ kind: 'tap', target }), target);
  const tap = { kind: 'tap', target: 'id/btnDeleteAll' } as const;
  assert.ok(!refuses(tap, { ...online, instructions: 'Delete a task' }));
  assert.ok(!refuses(tap, { ...online, androidHasInternet: false }));
  assert.ok(!refuses(tap, { ...online, androidJourney: { actions: [], check: { target: 'a', expected: 'b' } } }));
});

test('a replay looks at the names of its controls again', async (context) => {
  let label = 'View';
  const { openAndroidDevice, done } = await setup(context, (_, step) => [{ ...node, text: step ? 'Wrong' : label }]);
  const { signal } = new AbortController();
  const runner = new AndroidRunner(await openAndroidDevice('/a.apk', signal), signal, async () => {});
  const journey = {
    actions: [{ kind: 'tap', target: 'id/status' } as const],
    check: { target: 'id/status', expected: 'Right' },
  };
  const guard = guardFor(online);
  assert.equal((await runner.replay(journey, 'Wrong', 1, { guard })).reproduced, 1);
  label = 'Delete';
  const outcome = await runner.replay(journey, 'Wrong', 1, { guard });
  assert.equal(outcome.completed, 0);
  assert.match(outcome.note!, /delete something online/);
  assert.equal(done.length, 1);
});

test('only an instruction to delete allows it', () => {
  for (const instructions of [
    'Delete a task',
    'Try deleting a task',
    'Check that it deletes tasks',
    'Do not buy anything. Delete a task',
    'Delete the account that I want gone',
    'Open example.com and delete a task, e.g. Milk',
  ])
    assert.ok(!isForbiddenDestructiveControl('Delete', instructions), instructions);
  for (const instructions of [
    'Explore',
    'Do not delete anything',
    'Don’t buy, order or delete anything',
    'Never delete',
    'Explore without deleting tasks',
    'Check deleted messages',
    'No deleting any tasks',
    'Test everything except deleting tasks',
    'Do not\ndelete anything',
    'Don’t delete',
    'Dont delete',
    'Avoid deleting',
    'Deleting is prohibited',
    'Check permissions for users who aren’t allowed to delete',
    "Check that the Delete button is disabled. Don't delete anything.",
    'Delete a task. Never delete a list',
    'Don’t click example.com’s Delete button',
    'Do not use e.g. Delete or Erase',
    'Try everything excluding Delete',
  ])
    assert.ok(isForbiddenDestructiveControl('Delete', instructions), instructions);
  assert.ok(!isForbiddenDestructiveControl('Close account', 'Close account at the end'));
});
