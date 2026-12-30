import assert from 'node:assert/strict';
import test from 'node:test';
import type { AndroidAction, Finding, ModelInfo } from '@probe/contract';
import {
  androidFormProblem,
  type AndroidFormValues,
  apkError,
  followsWrittenSteps,
  packageOf,
  summarizeComparison,
  listAndroidUsers,
  toAndroidLaunchInput,
} from '../../src/lib/android.ts';
import { sessionViewsOf } from '../../src/lib/session-views.ts';

const journey: AndroidFormValues = {
  apk: ' /builds/app-debug.apk ',
  localPorts: '',
  hasInternet: false,
  resetCommand: '',
  signInId: null,
  approach: 'journey',
  instructions: 'Kept while the other approach is chosen',
  steps: [
    { id: 1, action: { kind: 'tap', target: ' id/add ' } },
    { id: 2, action: { kind: 'swipe', direction: 'up' } },
    { id: 3, action: { kind: 'back' } },
  ],
  checkTarget: ' id/items ',
  expectedText: 'Items: 1 ',
  maxMinutes: 5,
};
const explore: AndroidFormValues = { ...journey, approach: 'explore', instructions: ' Add items ' };
const model = { ref: 'opencode:go/flash', billing: 'subscription' } as ModelInfo;

test('an Android launch has a journey or a model, never both', () => {
  const written = toAndroidLaunchInput(journey, model);
  assert.deepEqual(written, {
    apk: '/builds/app-debug.apk',
    maxMinutes: 5,
    instructions: 'Check that id/items shows “Items: 1 ”',
    journey: {
      actions: [{ kind: 'tap', target: 'id/add' }, { kind: 'swipe', direction: 'up' }, { kind: 'back' }],
      check: { target: 'id/items', expected: 'Items: 1 ' },
    },
  });
  assert.deepEqual(toAndroidLaunchInput(explore, model), {
    apk: '/builds/app-debug.apk',
    maxMinutes: 5,
    instructions: 'Add items',
    modelRef: 'opencode:go/flash',
  });
});

test('a check that expects its own target is about a text being there', () => {
  const { instructions, journey: launched } = toAndroidLaunchInput(
    { ...journey, checkTarget: 'Buy milk', expectedText: 'Buy milk' },
    null,
  );
  assert.equal(instructions, 'Check that “Buy milk” is on the screen');
  assert.deepEqual(launched?.check, { target: 'Buy milk', expected: 'Buy milk' });
});

test('local ports are sent as numbers, and only when there are some', () => {
  assert.deepEqual(toAndroidLaunchInput({ ...journey, localPorts: '3000, 8081' }, null).localPorts, [3000, 8081]);
  assert.ok(!('localPorts' in toAndroidLaunchInput(journey, null)));
});

test('only the full path of an .apk file is accepted', () => {
  assert.equal(apkError('/builds/app-debug.apk'), '');
  assert.equal(apkError('C:\\builds\\app-debug.apk'), '');
  for (const path of ['', '  ', 'app-debug.apk', '~/app-debug.apk', '/builds/app.aab']) assert.ok(apkError(path), path);
});

test('the Android form points at the first thing to correct', () => {
  const fieldOf = (patch: Partial<AndroidFormValues>, chosen: ModelInfo | null = null) =>
    androidFormProblem({ ...journey, ...patch }, chosen)?.field;
  assert.equal(fieldOf({}), undefined, 'written steps need no model');
  assert.equal(fieldOf({ apk: '' }), 'apk');
  assert.equal(fieldOf({ steps: [] }), 'steps');
  assert.equal(fieldOf({ steps: [{ id: 1, action: { kind: 'tap', target: ' ' } }] }), 'steps');
  const typeInto = (target: string, text: string) =>
    fieldOf({ steps: [{ id: 1, action: { kind: 'type', target, text } }] });
  assert.equal(typeInto('id/name', "Milk & 'bread'"), undefined);
  for (const [target, text] of [
    ['', 'Milk'],
    ['id/name', ' '],
    ['id/name', 'Käse'],
    ['id/name', '100%safe'],
  ])
    assert.equal(typeInto(target!, text!), 'steps', text);
  for (const localPorts of ['80', 'localhost:3000', '3000; 1', '70000', '3000 3000', '3001 3002 3003 3004 3005 3006'])
    assert.equal(fieldOf({ localPorts }), 'localPorts', localPorts);
  assert.equal(fieldOf({ localPorts: ' 3000, 8081 ' }), undefined);
  assert.equal(fieldOf({ checkTarget: '' }), 'check');
  assert.equal(fieldOf({ expectedText: ' ' }), 'check');
  assert.equal(fieldOf({ ...explore, instructions: '' }, model), 'instructions');
  assert.equal(fieldOf({ ...explore, instructions: 'Use [masked]' }, model), 'instructions');
  assert.equal(fieldOf(explore), 'model');
  assert.equal(fieldOf(explore, model), undefined);
});

test('a model that costs money cannot explore Android, because nothing would stop it at a budget', () => {
  for (const billing of ['api', 'unknown'] as const)
    assert.equal(androidFormProblem(explore, { ...model, billing })?.field, 'model');
  for (const billing of ['free', 'local'] as const)
    assert.equal(androidFormProblem(explore, { ...model, billing }), null);
});

test('replays that did not finish are no verdict about the other build', () => {
  const titleOf = (verification: Finding['verification'], reproduced: number) =>
    summarizeComparison({ verification, replays: { reproduced, completed: 3, planned: 3 } } as Finding).title;
  assert.equal(titleOf('Verified', 3), 'The bug still shows');
  assert.equal(titleOf('No longer reproduces', 0), 'No longer reproduces');
  assert.equal(titleOf('Not verified', 1), 'The bug shows in some replays');
  assert.equal(titleOf('Not verified', 0), 'No verdict');
  for (const verification of ['Verification error', 'Interrupted', 'Verifying'] as const)
    assert.equal(titleOf(verification, 0), 'No verdict');
});

test('Android sessions have no map, and web sessions keep all views', () => {
  const session = { targetUrl: 'android://dev.probe.sample/abc', modelRef: 'android:journey' };
  assert.deepEqual(sessionViewsOf(session as never), ['live', 'replay', 'findings']);
  assert.equal(sessionViewsOf({ targetUrl: 'http://localhost:3000' } as never).length, 4);
  assert.equal(packageOf(session.targetUrl), 'dev.probe.sample');
  assert.equal(followsWrittenSteps(session), true);
  assert.equal(followsWrittenSteps(model as never), false);
});

test('a row to swipe can be left out, and a control to hold cannot', () => {
  const actionsOf = (...actions: AndroidAction[]) =>
    toAndroidLaunchInput({ ...journey, steps: actions.map((action, id) => ({ id, action })) }, null).journey!.actions;
  assert.deepEqual(
    actionsOf(
      { kind: 'swipe', direction: 'left', target: ' Milk ' },
      { kind: 'swipe', direction: 'up', target: ' ' },
      { kind: 'hold', target: ' Milk ' },
    ),
    [
      { kind: 'swipe', direction: 'left', target: 'Milk' },
      { kind: 'swipe', direction: 'up' },
      { kind: 'hold', target: 'Milk' },
    ],
  );
  const problem = androidFormProblem({ ...journey, steps: [{ id: 1, action: { kind: 'hold', target: '' } }] }, null);
  assert.match(problem!.message, /step 1 holds/);
});

test('the internet is off unless it was switched on', () => {
  assert.ok(!('hasInternet' in toAndroidLaunchInput(journey, null)));
  assert.equal(toAndroidLaunchInput({ ...journey, hasInternet: true }, null).hasInternet, true);
});

test('a server is only reset when there is one', () => {
  const inputOf = (localPorts: string, hasInternet = false) =>
    toAndroidLaunchInput({ ...journey, localPorts, hasInternet, resetCommand: ' ./reset.sh ' }, null);
  assert.equal(inputOf('', true).resetCommand, './reset.sh');
  assert.equal(inputOf('3000').resetCommand, './reset.sh');
  assert.ok(!('resetCommand' in inputOf('')));
});

test('a user is launched by ID, and only saved Android users are offered', () => {
  assert.ok(!('signInId' in toAndroidLaunchInput(journey, null)));
  assert.equal(toAndroidLaunchInput({ ...journey, signInId: 'ana' }, null).signInId, 'ana');
  const user = { id: 'ana', name: 'Ana', savedAt: 1 };
  const android = { localPorts: [], isAccountChecked: false, buildDigest: 'd' };
  const project = {
    id: 'notes',
    name: 'dev.notes',
    path: null,
    startCommand: null,
    url: 'android://dev.notes/signer',
    kind: 'url' as const,
    createdAt: 1,
    signIns: [{ ...user, android }],
  };
  const web = { ...project, url: 'http://localhost:3000', signIns: [user] };
  assert.deepEqual(listAndroidUsers([web, project]), [
    { projectId: 'notes', packageName: 'dev.notes', user: { ...user, android } },
  ]);
});
