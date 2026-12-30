import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { cleanUp } from '../../../eval/android/ownership/watchdog.ts';
import { createPrivateVolume, findVolumes } from '../../../eval/android/ownership/private-volume.ts';
import { createRunFolder, identifyFolder } from '../../../eval/android/ownership/run-folder.ts';
import { describeSides } from '../../../eval/android/ownership/side.ts';
import type { SignInSigns } from '../src/android/device.ts';
import { seal, unseal } from '../src/android/driver/device-disk.ts';
import { insist } from '../src/android/driver/insist.ts';
import { confineGuest, confineWindow, hasTried } from '../src/android/driver/network-wall.ts';
import { findSigns, isSignedIn } from '../src/android/driver/sign-in-signs.ts';
import { HIDDEN_ACCOUNT, hideAccount, namesAccount } from '../src/android/driver/account-text.ts';
import { listTexts, listTextsAroundFields, readElements, toNodes } from '../src/android/driver/view-tree.ts';

const HOME = ['id:id/title', 'Your notes', 'id:id/account', 'Signed in as ana@example.test', '3 notes'];
const HOME_LATER = ['id:id/title', 'Your notes', 'id:id/account', 'Signed in as ana@example.test', '4 notes'];
const SIGN_IN = ['id:id/title', 'Continue with your account'];
const tools = 'emulator 1';

test('an account is found in capitals and over two lines, but not in another word', () => {
  assert.equal(hideAccount('Hello JANE  DOE!', 'Jane Doe'), 'Hello [account]!');
  assert.equal(hideAccount('Jane\nDoe', 'Jane Doe'), '[account]');
  assert.equal(hideAccount('Bananas for ana', 'ana'), 'Bananas for [account]');
  assert.equal(hideAccount('ようこそana@example.testさん', 'ana@example.test'), 'ようこそ[account]さん');
  assert.ok(!namesAccount('a+b@example.test', 'a.b@example.test'));
});

test('another account whose name holds this one is another account', () => {
  const ana = 'ana@example.test';
  for (const own of [ana, `Signed in as ${ana}.`, `(${ana})`, `ANA@example.test`, `ようこそ${ana}さん`])
    assert.ok(namesAccount(own, ana), own);
  for (const other of [`ben.${ana}`, `ben+${ana}`, `team_${ana}`, `not-${ana}`, `${ana}.other.com`])
    assert.ok(!namesAccount(other, ana), other);
  assert.ok(namesAccount('@jdoe', 'jdoe'));
  // The code of an app names its controls the same for everybody.
  const signs = { signedIn: ['Home'], signedOut: [], accountText: 'admin', tools };
  assert.ok(!isSignedIn(['Home', 'id:com.example.admin:id/home'], signs));
  assert.ok(isSignedIn(['Home', 'Admin'], signs));
});

test('an attempt on the network counts only when it began', () => {
  assert.ok(hasTried('tried'));
  assert.ok(hasTried('tried\r\nnc: connect: Connection refused'));
  for (const answer of ['', "sh: can't fork - try again", 'tried\nsh: nc: not found', 'tried\nsh: exec: Out of memory'])
    assert.ok(!hasTried(answer), answer);
});

test('signs are what every signed-in start shows and a signed-out one does not', () => {
  const signs = findSigns([HOME, HOME_LATER], SIGN_IN);
  assert.deepEqual(signs, {
    signedIn: ['Your notes', 'id:id/account', 'Signed in as ana@example.test'],
    signedOut: ['Continue with your account'],
  });
  assert.ok(isSignedIn(['Your notes', '9 notes'], { ...signs, tools }));
  assert.ok(!isSignedIn(SIGN_IN, { ...signs, tools }));
  assert.ok(!isSignedIn([...HOME, 'Continue with your account'], { ...signs, tools }));
  assert.ok(!isSignedIn(null, { ...signs, tools }), 'a password field');
  assert.ok(!isSignedIn(['Something else'], { ...signs, tools }));
});

test('what is left of a screen, such as its title, does not count as signed in', () => {
  const home = ['id:android:id/content', 'Notes', 'id:id/list', 'id:id/add', 'id:id/search', 'id:id/menu'];
  const signs = { ...findSigns([home, home], ['Notes', 'Password']), tools };
  assert.ok(!signs.signedIn.includes('id:android:id/content'));
  assert.ok(isSignedIn(['Notes', 'id:id/list', 'New today'], signs));
  assert.ok(!isSignedIn(['id:android:id/content', 'Notes', 'Your session has ended'], signs));
  // A server that takes a token once can turn the second start away without a password field.
  assert.throws(
    () => findSigns([home, ['Notes', 'id:id/menu', 'Your session has ended']], ['Welcome']),
    /one start only/,
  );
});

test('the labels of a password screen are signs of being signed out', () => {
  assert.deepEqual(findSigns([HOME, HOME], ['id:id/title', 'Password']).signedOut, ['Password']);
});

test('a named account has to be there on every start', () => {
  const signs: SignInSigns = { ...findSigns([HOME, HOME_LATER], SIGN_IN, 'ana@example.test'), tools };
  assert.ok(isSignedIn(HOME, signs));
  assert.ok(!isSignedIn(['Your notes', 'id:id/account', 'Signed in as ben@example.test'], signs));
  assert.throws(() => findSigns([HOME, HOME_LATER], SIGN_IN, 'ben@example.test'), /does not show/);
});

test('a sign-in that cannot be reused, or told apart, is refused', () => {
  assert.throws(() => findSigns([null, HOME], SIGN_IN), /asks for a password/);
  assert.throws(() => findSigns([HOME, null], SIGN_IN), /one start only/);
  assert.throws(() => findSigns([HOME, HOME], HOME), /same screen/);
});

const SECRET = 'refresh-token-4711';
const dataKey = 'ab'.repeat(32);

async function sealedFile(context: TestContext) {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-sealed-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'ana.sealed');
  await seal(Readable.from([Buffer.from(SECRET), Buffer.alloc(200_000, 7)]), file, { dataKey, owner: 'ana' });
  return file;
}

async function open(file: string, key: { dataKey: string; owner: string }) {
  const parts: Buffer[] = [];
  const target = new Writable({ write: (part, _, done) => (parts.push(part as Buffer), done()) });
  await unseal(file, target, key);
  return Buffer.concat(parts);
}

test('a sealed device opens with its key and its owner, and only whole', async (context) => {
  const file = await sealedFile(context);
  assert.equal((await stat(file)).mode & 0o077, 0);
  assert.ok(!(await readFile(file)).includes(SECRET));
  const content = await open(file, { dataKey, owner: 'ana' });
  assert.ok(content.subarray(0, SECRET.length).equals(Buffer.from(SECRET)));
  assert.equal(content.length, SECRET.length + 200_000);
  await assert.rejects(open(file, { dataKey, owner: 'ben' }));
  await assert.rejects(open(file, { dataKey: 'cd'.repeat(32), owner: 'ana' }));
  const bytes = await readFile(file);
  for (const changed of [bytes.subarray(0, -40), Buffer.from(bytes).fill(1, 100, 101), Buffer.alloc(5)]) {
    await writeFile(file, changed);
    await assert.rejects(open(file, { dataKey, owner: 'ana' }));
  }
  await assert.rejects(seal(Readable.from(['x']), file, { dataKey, owner: 'ana' }), /EEXIST/);
});

test('the account is hidden from controls and pictures, and nothing else is', () => {
  const node = (values: string) =>
    `<node package="dev.app" password="false" enabled="true" clickable="false" resource-id="" ${values}/>`;
  const dump = `<?xml version="1.0"?><hierarchy rotation="0">${node('text="Signed in as ana@example.test" content-desc="" bounds="[0,10][200,60]"')}${node('text="Notes" content-desc="Of ana@example.test" bounds="[0,60][200,90]"')}${node('text="Add" content-desc="" bounds="[0,90][200,120]"')}</hierarchy>`;
  const elements = readElements(dump, 'dev.app');
  const { nodes, hidden } = toNodes(elements, 'ana@example.test');
  assert.deepEqual(
    nodes.map(({ text, description }) => [text, description]),
    [
      [`Signed in as ${HIDDEN_ACCOUNT}`, ''],
      ['Notes', `Of ${HIDDEN_ACCOUNT}`],
      ['Add', ''],
    ],
  );
  assert.deepEqual(hidden, [
    { x: 0, y: 10, w: 200, h: 50 },
    { x: 0, y: 60, w: 200, h: 30 },
  ]);
  assert.ok(listTexts(elements).includes('Of ana@example.test'));
  // An address of anybody else is hidden too, in the same places.
  for (const other of [undefined, 'ben@example.test']) {
    const about = toNodes(elements, other);
    assert.doesNotMatch(JSON.stringify(about.nodes.map(({ text, description }) => [text, description])), /ana/);
    assert.deepEqual(about.hidden, hidden);
  }
});

test('an early command is tried again, and one that never works still fails', async () => {
  let calls = 0;
  const worksThird = async () => (++calls < 3 ? Promise.reject(Error('fork failed')) : calls);
  assert.equal(await insist(worksThird, 0), 3);
  await assert.rejects(
    insist(() => Promise.reject(Error('fork failed')), 0),
    /fork failed/,
  );
});

test('the sign-in screen of an app without data gives its labels, never what a field holds', () => {
  const node = (values: string) => `<node package="dev.app" resource-id="" content-desc="" ${values}/>`;
  const dump = `<?xml version="1.0"?><hierarchy rotation="0">${node('text="Welcome" password="false" class="android.widget.TextView"')}${node('text="typed name" password="false" class="android.widget.EditText"')}${node('text="dots" password="true" class="android.widget.EditText"')}</hierarchy>`;
  assert.deepEqual(listTextsAroundFields(dump, 'dev.app'), ['Welcome']);
  assert.throws(() => readElements(dump, 'dev.app'), /password/);
  const loading = dump.replace('android.widget.TextView', 'android.widget.ProgressBar');
  assert.throws(() => listTextsAroundFields(loading, 'dev.app'), /loading/);
});

test('a window has the same wall as every other device, and nothing more allowed', () => {
  const { probe } = describeSides('/private/tmp/probe-g1-run.abcdef', 0, 5640);
  const [wall, window] = [confineGuest(probe, { ports: [3000] }), confineWindow(probe, { ports: [3000] })];
  assert.ok(window.startsWith(wall));
  assert.match(window.slice(wall.length), /^\n\(deny mach-lookup [^\n]*\)$/);
});

test('only volumes inside the folder are found', () => {
  const mounts = [
    '/dev/disk9s1 on /private/tmp/run.a/probe/avd (apfs, local, nobrowse)',
    '/dev/disk8s1 on /private/tmp/run.ab/probe/avd (apfs, local)',
    '/dev/disk7s1 on /Volumes/A disk (1) (apfs, local)',
  ].join('\n');
  assert.deepEqual(findVolumes(mounts, '/private/tmp/run.a'), ['/private/tmp/run.a/probe/avd']);
  assert.deepEqual(findVolumes(mounts, '/Volumes'), ['/Volumes/A disk (1)']);
});

test(
  'the cleanup removes a run folder with a mounted private volume',
  { skip: process.platform !== 'darwin' },
  async () => {
    const folder = await createRunFolder();
    const volume = path.join(folder, 'avd');
    await createPrivateVolume(volume);
    await writeFile(path.join(volume, 'disk'), SECRET);
    await mkdir(path.join(volume, 'private-home'));
    await symlink(path.join(volume, 'private-home'), path.join(folder, 'home'));
    const image = await readFile(`${volume}.sparseimage`);
    assert.ok(!image.includes(SECRET));
    assert.deepEqual(await cleanUp(await identifyFolder(folder)), { stopped: true, removed: true });
    await assert.rejects(access(folder));
  },
);
