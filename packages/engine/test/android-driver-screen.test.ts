import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ApkFacts } from '../../../eval/android/inspect-apk.ts';
import { quoteForShell, swipePath } from '../src/android/driver/app-on-device.ts';
import { describeScreen as describeForTester } from '../src/android/describe-screen.ts';
import { requireEligibleBuild } from '../src/android/driver/eligible-build.ts';
import { findTarget } from '../src/android/driver/find-target.ts';
import { takeAnswer } from '../src/android/driver/screen-reader.ts';
import { findControl } from '../src/android/journey/find-control.ts';
import { isSameScreen } from '../src/android/journey/screen-changes.ts';
import { keepAppOnly, parseCapture, toJpeg } from '../src/android/driver/screen-picture.ts';
import { measureFocusedField, readNodes } from '../src/android/driver/view-tree.ts';
import { cleanText } from '../src/android/driver/visible-text.ts';
import { AppNotInFront, findTouchPoint, isCovered, isSameFront, readFront } from '../src/android/driver/windows.ts';

const APP = 'dev.probe.fixture';

/** Shaped after `dumpsys window windows` of Android 14, shortened. */
function describeWindow(index: number, id: string, values: Partial<Record<string, string>> = {}) {
  const {
    owner = APP,
    flags = 'LAYOUT_IN_SCREEN SPLIT_TOUCH',
    frame = '[0,0][1080,2400]',
    isVisible = 'true',
  } = values;
  return `  Window #${index} Window{${id} u0 ${owner}/Some Title}:
    mDisplayId=0 rootTaskId=5 mSession=Session{1 2:u0a1} mClient=android.os.BinderProxy@1
    mOwnerUid=10190 showForAllUsers=false package=${owner} appop=NONE
    mAttrs={(0,0)(fillxfill) sim={adjust=pan} ty=BASE_APPLICATION fmt=TRANSPARENT
      fl=${flags}
      pfl=NO_MOVE_ANIMATION}
    Frames: parent=[0,0][1080,2400] display=[0,0][1080,2400] frame=${frame} last=[0,0][0,0] insetsChanged=false
    isOnScreen=true
    isVisible=${isVisible}
`;
}

const HEADER = 'WINDOW MANAGER WINDOWS (dumpsys window windows)\n';
const BAR = describeWindow(0, 'aa', {
  owner: 'com.android.systemui',
  frame: '[0,0][1080,100]',
  flags: 'NOT_FOCUSABLE',
});
const HIDDEN = describeWindow(1, 'ab', { owner: 'com.android.systemui', flags: 'SECURE', isVisible: 'false' });
const WINDOWS = HEADER + BAR + HIDDEN + describeWindow(2, 'bb');
const focusOn = (id: string) => `Display: mDisplayId=0\n  mCurrentFocus=Window{${id} u0 title}\n  mFocusedApp=x\n`;

test('only an unprotected window of the app counts as in front', () => {
  const front = readFront(WINDOWS, focusOn('bb'), APP);
  assert.deepEqual(front.focused.box, { x: 0, y: 0, w: 1080, h: 2400 });
  assert.equal(front.visible.length, 2);
  assert.ok(isSameFront(front, readFront(WINDOWS, focusOn('bb'), APP)));
  assert.throws(() => readFront(WINDOWS, focusOn('aa'), APP), AppNotInFront);
  assert.throws(() => readFront(WINDOWS, '  mCurrentFocus=null\n', APP), /No window/);
  const secure = HEADER + describeWindow(0, 'bb', { flags: 'LAYOUT_IN_SCREEN SECURE' });
  assert.throws(() => readFront(secure, focusOn('bb'), APP), /protects this screen/);
});

test('an unknown window format is refused', () => {
  const numericFlags = HEADER + describeWindow(0, 'bb', { flags: '0x81810100' });
  for (const text of [
    '',
    numericFlags,
    WINDOWS.replaceAll('isVisible', 'isShown'),
    WINDOWS.replaceAll(' frame=', ' f='),
  ]) {
    assert.throws(() => readFront(text, focusOn('bb'), APP), /unknown way/);
  }
});

test('a point below a touchable window is covered', () => {
  const front = readFront(WINDOWS, focusOn('bb'), APP);
  assert.equal(isCovered(front, { x: 500, y: 50 }), true);
  assert.equal(isCovered(front, { x: 500, y: 500 }), false);
  assert.equal(isCovered(front, { x: 5000, y: 500 }), true);
  const untouchable = WINDOWS.replace('fl=NOT_FOCUSABLE', 'fl=NOT_FOCUSABLE NOT_TOUCHABLE');
  assert.equal(isCovered(readFront(untouchable, focusOn('bb'), APP), { x: 500, y: 50 }), false);
});

test('a control that is half covered is touched where it can be', () => {
  const front = readFront(WINDOWS, focusOn('bb'), APP);
  assert.deepEqual(findTouchPoint(front, { x: 0, y: 200, w: 100, h: 100 }), { x: 50, y: 250 });
  assert.deepEqual(findTouchPoint(front, { x: 0, y: 40, w: 100, h: 100 }), { x: 50, y: 115 }, 'below the bar');
  assert.equal(findTouchPoint(front, { x: 0, y: 0, w: 100, h: 90 }), undefined);
});

test('IDs that a web framework makes up on every visit are left out', () => {
  const nodes = readNodes(
    describeScreen(
      describeNode({ 'resource-id': ':r1a:', text: 'A' }),
      describeNode({ 'resource-id': ':rh:-label', text: 'B' }),
      describeNode({ 'resource-id': 'mui-component-select-theme', text: 'C' }),
      describeNode({ 'resource-id': 'mui-482', text: 'D' }),
      describeNode({ 'resource-id': 'headlessui-menu-button-:r3:', text: 'E' }),
      describeNode({ 'resource-id': 'mui-step-1', text: 'F' }),
    ),
    APP,
  );
  assert.deepEqual(
    nodes.map(({ id }) => id),
    ['', '', 'mui-component-select-theme', '', '', 'mui-step-1'],
  );
});

function describeNode(values: Record<string, string>, children = '') {
  const all = { text: '', 'resource-id': '', package: APP, 'content-desc': '', enabled: 'true', clickable: 'false' };
  const attributes = { ...all, password: 'false', bounds: '[0,0][1080,2400]', ...values };
  const text = Object.entries(attributes).map(([name, value]) => `${name}="${value}"`);
  return `<node index="0" ${text.join(' ')}>${children}</node>`;
}

function describeScreen(...nodes: string[]) {
  const header = "<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>";
  return `${header}<hierarchy rotation="0">${describeNode({}, nodes.join(''))}</hierarchy>UI hierchary dumped to: /dev/tty\n`;
}

const ADD = { 'resource-id': `${APP}:id/add`, text: 'Add &amp; save', clickable: 'true', bounds: '[63,220][400,346]' };

test('controls come with full IDs, readable text and pixel boxes', () => {
  assert.deepEqual(readNodes(describeScreen(describeNode(ADD)), APP), [
    {
      id: `${APP}:id/add`,
      text: 'Add & save',
      description: '',
      box: { x: 63, y: 220, w: 337, h: 126 },
      enabled: true,
      clickable: true,
    },
  ]);
});

test('a text with double quotes comes between single ones', () => {
  const plain = describeNode({ text: `Tom's list` });
  const quoted = describeNode({ text: 'QUOTED' }).replace('"QUOTED"', `'Say "hi", don&apos;t &lt;shout&gt; a="b"'`);
  assert.deepEqual(
    readNodes(describeScreen(plain, quoted), APP).map(({ text }) => text),
    [`Tom's list`, `Say "hi", don't <shout> a="b"`],
  );
});

test('a password field, another app and a failed dump are refused', () => {
  assert.throws(() => readNodes(describeScreen(describeNode({ password: 'true' })), APP), /password/);
  assert.throws(() => readNodes(describeScreen(describeNode({ package: 'com.other' })), APP), AppNotInFront);
  assert.throws(() => readNodes('ERROR: could not get idle state.', APP), /could not be read/);
});

test('private values and invisible characters are taken out of visible text', () => {
  assert.equal(cleanText('  Items:\n 2 '), 'Items: 2');
  assert.equal(cleanText('Hi jo@example.com, card 4111 1111 1111 1111'), 'Hi [email], card [number]');
  assert.equal(cleanText('a\u202eb\u0000c'), 'abc');
  assert.equal(cleanText('Order 12345 on 2026-12-29'), 'Order 12345 on 2026-12-29');
});

test('a label inside an unnamed box is described by what the box does', () => {
  const nodes = readNodes(
    describeScreen(
      describeNode({ class: 'android.widget.EditText', clickable: 'true', bounds: '[0,200][1080,400]' }),
      describeNode({ text: 'Title', bounds: '[40,260][200,340]' }),
      describeNode({ clickable: 'true', enabled: 'false', bounds: '[900,2200][1040,2340]' }),
      describeNode({ 'content-desc': 'Save', bounds: '[930,2230][1000,2300]' }),
      describeNode({ text: 'All tasks', bounds: '[40,500][400,560]' }),
    ),
    APP,
  );
  const [, json] = describeForTester({ nodes }).split('\n');
  assert.deepEqual(JSON.parse(json!), [
    { text: 'Title', field: true },
    { description: 'Save', clickable: true, disabled: true },
    { text: 'All tasks' },
  ]);
});

/** Shaped after a settings page drawn in a web view: links that repeat their label, inside a page that takes taps. */
const PAGE = [
  describeNode(
    { class: 'android.webkit.WebView', text: 'Display', bounds: '[0,63][1080,2400]' },
    describeNode(
      { 'resource-id': 'reactRoot', clickable: 'true', bounds: '[0,63][1080,2400]' },
      [
        describeNode(
          { 'content-desc': 'Display', clickable: 'true', bounds: '[34,540][1047,687]' },
          describeNode({ text: 'Display', bounds: '[149,582][1018,643]' }),
        ),
        describeNode({
          checkable: 'true',
          checked: 'true',
          clickable: 'true',
          text: 'Dark mode',
          bounds: '[34,700][90,760]',
        }),
        describeNode({ text: 'Dark mode', bounds: '[100,700][500,760]' }),
        describeNode({ text: 'Edit', clickable: 'true', bounds: '[34,800][200,860]' }),
        describeNode({ text: 'Edit', clickable: 'true', selected: 'true', bounds: '[34,900][200,960]' }),
        describeNode({ text: 'Version 1', bounds: '[34,1000][500,1060]' }),
      ].join(''),
    ),
  ),
];

test('a page reads like what a person sees: each control once, with its state, and no layout', () => {
  const nodes = readNodes(describeScreen(...PAGE), APP);
  const [, json] = describeForTester({ nodes }).split('\n');
  assert.deepEqual(JSON.parse(json!), [
    { text: 'Display', clickable: true },
    { text: 'Dark mode', clickable: true, checked: true },
    { text: 'Dark mode' },
    { name: 'Edit [1 of 2]', text: 'Edit', clickable: true },
    { name: 'Edit [2 of 2]', text: 'Edit', clickable: true, selected: true },
    { text: 'Version 1' },
  ]);
  assert.equal(findTarget(nodes, 'Display').box.y, 540, 'the link, not its label or the title of the page');
  assert.equal(findTarget(nodes, 'Dark mode').box.x, 34, 'the switch, not the words beside it');
});

test('of several alike, only a number chooses, and only while there are as many', () => {
  const nodes = readNodes(describeScreen(...PAGE), APP);
  assert.throws(() => findTarget(nodes, 'Edit'), /Several/);
  assert.equal(findTarget(nodes, 'Edit [2 of 2]').box.y, 900);
  // The number counts what a person sees from the top, however the app lists it.
  const listed = readNodes(
    describeScreen(
      describeNode({ text: 'Edit', clickable: 'true', bounds: '[0,900][100,960]' }),
      describeNode({ text: 'Edit', clickable: 'true', bounds: '[0,300][100,360]' }),
    ),
    APP,
  );
  assert.equal(findTarget(listed, 'Edit [1 of 2]').box.y, 300);
  for (const target of ['Edit [2 of 3]', 'Edit [3 of 2]', 'Edit [0 of 2]', 'Remove [1 of 1]'])
    assert.throws(() => findTarget(nodes, target), /No control/, target);
  assert.throws(() => findControl({ nodes }, 'Edit'), /2 controls.*“?"Edit \[1 of 2\]"/);
});

test('a checkbox or icon without a name is known by what it stands beside', () => {
  const row = (task: string, top: number) => [
    describeNode({ checkable: 'true', clickable: 'true', bounds: `[40,${top}][140,${top + 100}]` }),
    describeNode({ text: task, bounds: `[160,${top + 20}][600,${top + 80}]` }),
    describeNode({ clickable: 'true', bounds: `[900,${top}][1000,${top + 100}]` }),
  ];
  const nodes = readNodes(
    describeScreen(
      describeNode({ clickable: 'true', bounds: '[0,280][1080,420]' }, row('Buy milk', 300).join('')),
      ...row('Fix bike', 450),
      describeNode({ clickable: 'true', bounds: '[900,2200][1040,2340]' }),
    ),
    APP,
  );
  const [, json] = describeForTester({ nodes }).split('\n');
  assert.deepEqual(
    (JSON.parse(json!) as { name?: string; text?: string }[]).map(({ name, text }) => name ?? text),
    [
      'checkbox beside Buy milk',
      'Buy milk',
      'button beside Buy milk',
      'checkbox beside Fix bike',
      'Fix bike',
      'button beside Fix bike',
    ],
    'the lone button at the bottom has nothing beside it',
  );
  assert.equal(findTarget(nodes, 'checkbox beside Fix bike').box.y, 450);
  assert.equal(findTarget(nodes, 'button beside Buy milk').box.x, 900);
  assert.throws(() => findTarget(nodes, 'checkbox beside Sell car'), /No control/);
});

test('a name around everything is beside nothing, and a switch in a row keeps its state', () => {
  const nodes = readNodes(
    describeScreen(
      describeNode(
        { 'content-desc': 'Task list', bounds: '[0,200][1080,2000]' },
        describeNode({ checkable: 'true', clickable: 'true', bounds: '[40,300][140,400]' }) +
          describeNode({ text: 'Buy milk', bounds: '[160,320][600,380]' }),
      ),
      describeNode(
        { 'content-desc': 'Dark mode', clickable: 'true', bounds: '[0,2100][1080,2200]' },
        describeNode({ text: 'Dark mode', checkable: 'true', checked: 'true', bounds: '[900,2110][1000,2190]' }),
      ),
    ),
    APP,
  );
  assert.equal(findTarget(nodes, 'checkbox beside Buy milk').box.y, 300);
  assert.ok(nodes.some(({ isChecked, text }) => isChecked && text === 'Dark mode'));
});

test('words inside a button of their own are no caption', () => {
  const nodes = readNodes(
    describeScreen(
      describeNode({ text: 'Continue', clickable: 'true', bounds: '[0,100][400,200]' }),
      describeNode(
        { clickable: 'true', bounds: '[0,900][400,1000]' },
        describeNode({ text: 'Continue', bounds: '[20,920][300,980]' }),
      ),
    ),
    APP,
  );
  assert.throws(() => findTarget(nodes, 'Continue'), /Several/);
  assert.equal(findTarget(nodes, 'Continue [2 of 2]').box.y, 920);
});

test('a name that a button shows twice stays, and an icon gets no words', () => {
  const button = (...inner: string[]) =>
    readNodes(describeScreen(describeNode({ clickable: 'true', 'content-desc': 'Save' }, inner.join(''))), APP);
  const once = describeNode({ text: 'Save' });
  assert.deepEqual(
    button(once).map(({ text }) => text),
    ['Save'],
  );
  assert.equal(button(once, once).length, 3);
  assert.equal(button(describeNode({ 'content-desc': 'Save' }))[0]!.text, '');
});

test('a field is emptied by its own length before Probe types', () => {
  const field = { class: 'android.widget.EditText', text: 'Milk &amp; eggs' };
  const lengthOf = (...nodes: string[]) => measureFocusedField(describeScreen(...nodes), APP);
  assert.equal(lengthOf(describeNode({ ...field, text: 'Other' }), describeNode({ ...field, focused: 'true' })), 11);
  assert.equal(lengthOf(describeNode({ ...field, text: '', focused: 'true' })), 0);
  assert.ok(lengthOf(describeNode(field)) >= 100, 'unknown, so better too many');
});

test('a switch that turns is a change of the screen', () => {
  const dark = (checked: string) =>
    readNodes(describeScreen(describeNode({ text: 'Dark', checkable: 'true', checked })), APP);
  assert.ok(isSameScreen({ nodes: dark('true') }, { nodes: dark('true') }));
  assert.ok(!isSameScreen({ nodes: dark('true') }, { nodes: dark('false') }));
});

test('answers of the screen reader are cut at the length they announce', () => {
  const text = 'Käse\n';
  const bytes = Buffer.concat([Buffer.from(`${Buffer.byteLength(text)}\n${text}`), Buffer.from('3\nab')]);
  const answer = takeAnswer(bytes)!;
  assert.equal(answer.text, text);
  assert.equal(takeAnswer(answer.rest), null);
  assert.equal(takeAnswer(Buffer.concat([answer.rest, Buffer.from('c')]))!.text, 'abc');
  assert.equal(takeAnswer(Buffer.from('0\n'))!.text, '');
  assert.equal(takeAnswer(Buffer.from('12')), null);
  for (const wrong of ['Killed\n', '-1\n', 'no line break at all']) assert.throws(() => takeAnswer(Buffer.from(wrong)));
});

test('a target is found by ID, text or description, and never guessed', () => {
  const nodes = readNodes(
    describeScreen(
      describeNode(ADD),
      describeNode({ text: 'Twice' }),
      describeNode({ text: 'Twice' }),
      describeNode({ 'content-desc': 'Open menu' }),
    ),
    APP,
  );
  for (const target of [`${APP}:id/add`, 'id/add', 'add', 'Add & save']) {
    assert.equal(findTarget(nodes, target), nodes[0]);
  }
  assert.equal(findTarget(nodes, 'Open menu').description, 'Open menu');
  assert.throws(() => findTarget(nodes, 'Twice'), /Several/);
  assert.throws(() => findTarget(nodes, 'dd'), /No control/);
  assert.throws(() => findTarget(nodes, ''), /Name a control/);
});

function capture(width: number, height: number, colour: number) {
  const header = Buffer.alloc(16);
  [width, height, 1, 1].forEach((value, index) => header.writeUInt32LE(value, index * 4));
  return Buffer.concat([header, Buffer.alloc(width * height * 4, colour)]);
}

test('a picture is kept only when it holds the app alone and did not change meanwhile', async (context) => {
  const front = readFront(WINDOWS, focusOn('bb'), APP);
  const still = capture(1080, 2400, 200);
  const newClock = Buffer.from(still);
  newClock[16 + 400] = 1;
  const picture = keepAppOnly([still, newClock], front);
  assert.ok(picture, 'only the painted bar differs');
  assert.equal(picture.pixels[0], 0);
  assert.equal(picture.pixels.at(-1), 200);
  const hiding = keepAppOnly([still, still], front, [{ x: 10, y: 500, w: 20, h: 5 }]);
  const shownAt = (x: number, y: number) => hiding!.pixels[(y * 1080 + x) * 4];
  assert.deepEqual([shownAt(10, 500), shownAt(29, 504), shownAt(30, 500), shownAt(10, 505)], [0, 0, 200, 200]);
  const movedApp = Buffer.from(still);
  movedApp.fill(1, movedApp.length - 400);
  assert.ok(!keepAppOnly([still, movedApp], front));
  // A blinking cursor is let through, anything wider is not.
  const paint = (width: number, height: number) => {
    const changed = Buffer.from(still);
    for (let row = 600; row < 600 + height; row += 1)
      changed.fill(9, 16 + (row * 1080 + 300) * 4, 16 + (row * 1080 + 300 + width) * 4);
    return changed;
  };
  assert.ok(keepAppOnly([still, paint(5, 70)], front));
  assert.ok(!keepAppOnly([still, paint(40, 70)], front));
  assert.ok(!keepAppOnly([still, paint(5, 400)], front));
  const beside = HEADER + describeWindow(0, 'bb') + describeWindow(1, 'cc', { owner: 'com.launcher' });
  assert.ok(!keepAppOnly([still, still], readFront(beside, focusOn('bb'), APP)));
  assert.equal(parseCapture(still.subarray(1)), null);

  const folder = await mkdtemp(path.join(tmpdir(), 'probe-android-picture-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  if (process.platform !== 'darwin') return;
  const jpeg = await toJpeg(picture, folder, new AbortController().signal);
  assert.equal(jpeg.toString('hex', 0, 3), 'ffd8ff');
  assert.deepEqual(await readdir(folder), []);
});

test('typed text cannot leave its quotes', () => {
  assert.equal(quoteForShell('Two litres'), "'Two litres'");
  assert.equal(quoteForShell("it's; $(reboot)"), "'it'\\''s; $(reboot)'");
  for (const text of ['', 'Käse', 'a\nb', 'a%sb']) assert.throws(() => quoteForShell(text), /type/);
});

test('swipes stay away from the edges', () => {
  const box = { x: 0, y: 0, w: 1080, h: 2400 };
  assert.deepEqual(swipePath(box, 'up'), [
    { x: 540, y: 1680 },
    { x: 540, y: 720 },
  ]);
  assert.deepEqual(swipePath(box, 'left'), [
    { x: 864, y: 1200 },
    { x: 216, y: 1200 },
  ]);
});

const FACTS: ApkFacts = {
  applicationId: APP,
  versionName: '1.0',
  versionCode: '1',
  minSdk: 26,
  targetSdk: 36,
  permissions: [],
  isDebuggable: true,
  isTestOnly: false,
  isSplit: false,
  launchers: [{ component: `${APP}.MainActivity`, aliasOf: null, isEnabled: true, isExported: true }],
  abis: [],
  framework: 'native',
  bundledCode: 'not-applicable',
  signers: ['signer'],
};

test('only an offline, debuggable build with one launcher and one signer is accepted', () => {
  const judge = (facts: Partial<ApkFacts>) =>
    requireEligibleBuild({ digest: 'digest', facts: { ...FACTS, ...facts }, failure: null });
  assert.equal(judge({}).launcher, `${APP}/${APP}.MainActivity`);
  const internet = { name: 'android.permission.INTERNET', onlyFromSdk23: true, maxSdkVersion: null };
  const launcher = FACTS.launchers[0]!;
  const refused: [Partial<ApkFacts>, RegExp][] = [
    [{ isDebuggable: 'unknown' }, /debuggable/],
    [{ isSplit: 'unknown' }, /split/],
    [{ launchers: [] }, /launcher/],
    [{ launchers: [launcher, { ...launcher, component: 'dev.other.Main' }] }, /exactly one launcher/],
    [{ launchers: [{ ...launcher, isEnabled: false }] }, /cannot be started/],
    [{ launchers: [{ ...launcher, isExported: false }] }, /cannot be started/],
    [{ launchers: [{ ...launcher, isEnabled: 'unknown' }] }, /cannot be started/],
    [{ signers: ['one', 'two'] }, /signer/],
    [{ abis: ['x86_64'] }, /native code/],
    [{ minSdk: 35 }, /SDK 35/],
    [{ bundledCode: 'not-found' }, /own code/],
  ];
  for (const [facts, reason] of refused) assert.throws(() => judge(facts), reason);
  // Other icons for the same screen, of which one is chosen.
  const icon = (name: string, isEnabled: boolean) => ({
    ...launcher,
    component: name,
    aliasOf: launcher.component,
    isEnabled,
  });
  const icons = [icon('a.Red', false), icon('a.Blue', true)];
  assert.equal(judge({ launchers: icons }).launcher, `${APP}/a.Blue`);
  assert.equal(judge({ launchers: [launcher, ...icons] }).launcher, `${APP}/${APP}.MainActivity`);
  // The wall contains the network, so asking for it is fine.
  assert.equal(judge({ permissions: [internet] }).packageName, APP);
  const unbundled = { digest: 'digest', facts: { ...FACTS, bundledCode: 'not-found' as const }, failure: null };
  assert.equal(requireEligibleBuild(unbundled, true).isCodeServed, true);
  assert.equal(judge({}).isCodeServed, undefined);
  assert.throws(() => requireEligibleBuild({ digest: null, facts: null, failure: 'signer-not-verified' }), /inspected/);
});

test('unfinished screens never settle', () => {
  assert.throws(() => readNodes(describeScreen(describeNode({ class: 'android.widget.ProgressBar' })), APP), /loading/);
  const nodes = readNodes(describeScreen(describeNode(ADD), describeNode({ text: 'add' })), APP);
  assert.throws(() => findTarget(nodes, 'add'), /Several/);
});
