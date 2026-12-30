import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidLaunchInput } from '@probe/contract';
import type { OpenAndroidDevice, OpenSignInDevice, SavedUser } from '../src/android/device.ts';
import { SIGN_IN_ENDED } from '../src/android/driver/device-error.ts';
import { systemClock } from '../src/android/journey/settle.ts';
import { androidPromptFor } from '../src/android/tools.ts';
import { startEngine } from '../src/engine/start-engine.ts';
import { createScriptedHarness, SCRIPTED_MODEL_REF, type TesterScript } from '../src/testing/scripted-harness.ts';

const ACCOUNT = 'ana@example.test';
const signs = { signedIn: ['Your notes'], signedOut: ['Sign in'], tools: 'emulator 1' };
const build = { packageName: 'dev.notes', signer: 'a', digest: 'd' };
const launch: AndroidLaunchInput = {
  apk: '/notes.apk',
  instructions: '',
  maxMinutes: 5,
  journey: {
    actions: [{ kind: 'tap', target: 'id/add' }],
    check: { target: 'id/count', expected: '1' },
  },
};

async function setup(context: TestContext, script?: TesterScript) {
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
  const dataDir = mkdtempSync(join(tmpdir(), 'android-sign-in-'));
  const state = {
    users: [] as (SavedUser | undefined)[],
    accountTexts: [] as (string | undefined)[],
    confirmations: 0,
    /** Confirmations after which the server has forgotten the user. */
    lastsFor: Infinity,
    saveError: '',
    windows: 0,
    whileSaving: async () => {},
    addsBy: 2,
    closeWindow: () => {},
  };
  const openSignInDevice: OpenSignInDevice = async (apk, signal) => {
    signal.throwIfAborted();
    state.windows++;
    const { promise: closed, resolve } = Promise.withResolvers<void>();
    signal.addEventListener('abort', () => resolve(), { once: true });
    state.closeWindow = resolve;
    return {
      build: apk.includes('other') ? { ...build, packageName: 'dev.other' } : build,
      closed,
      save: async ({ file }, accountText) => {
        state.accountTexts.push(accountText);
        if (state.saveError) throw Error(state.saveError);
        writeFileSync(file, 'sealed');
        await state.whileSaving();
        return { ...signs, ...(accountText ? { accountText } : {}) };
      },
      close: async () => resolve(),
    };
  };
  const openAndroidDevice: OpenAndroidDevice = async (_, __, ___, user) => {
    state.users.push(user);
    let count = 0;
    const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
    const read = async () => ({
      nodes: [
        { ...node, id: 'dev.notes:id/add', text: 'Add' },
        { ...node, id: 'dev.notes:id/leave', text: 'Log out', box: { ...node.box, y: 104 } },
        { ...node, id: 'dev.notes:id/count', text: String(count), box: { ...node.box, y: 204 } },
      ],
    });
    return {
      build: { ...build, digest: 'newer' },
      read,
      reset: async () => ((count = 0), read()),
      act: async () => void (count += state.addsBy),
      ...(user
        ? {
            confirmUser: async () => {
              if (++state.confirmations > state.lastsFor) throw Error(SIGN_IN_ENDED);
            },
          }
        : {}),
      close: async () => {},
    };
  };
  const engine = await startEngine({
    dataDir,
    openAndroidDevice,
    openSignInDevice,
    verifyReplays: 3,
    harnesses: script ? [createScriptedHarness(script)] : [],
    signIn: { readKey: async () => Buffer.alloc(32, 5), openVisibleBrowser: () => Promise.reject(Error('unused')) },
  });
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const { rpc } = engine;
  const signIn = async (name?: string, accountText?: string) => {
    await rpc('android.signIn.open', { apk: '/notes.apk', name });
    return rpc('android.signIn.save', { accountText });
  };
  const run = async (input: Partial<AndroidLaunchInput>) => {
    const { id } = await rpc('android.launch', { ...launch, ...input });
    for (let n = 0; n < 500; n++) {
      const session = await rpc('session.get', { id });
      if (session.endedAt) return session;
      await sleep(20);
    }
    throw Error('Android run never ended');
  };
  const listFiles = () => readdirSync(join(dataDir, 'android-sign-ins'));
  return { rpc, state, signIn, run, listFiles, dataDir, engine };
}

test('a saved user is the start of the run and of every replay', async (context) => {
  const { signIn, run, state, listFiles } = await setup(context);
  const project = await signIn('Ana', ACCOUNT);
  const [user] = project.signIns;
  assert.equal(project.url, 'android://dev.notes/a');
  assert.deepEqual(user!.android, { localPorts: [], isAccountChecked: true, buildDigest: 'd' });
  assert.ok(!JSON.stringify(project).includes(ACCOUNT), 'the account text stays in the engine');
  const session = await run({ signInId: user!.id });
  const [saved] = state.users;
  assert.equal(saved!.file.split('/').at(-1), listFiles()[0]);
  assert.equal(saved!.signs.accountText, ACCOUNT);
  assert.equal(saved!.owner, user!.id);
  assert.equal(saved!.appAddress, project.url);
  const [tester] = session.testers;
  assert.deepEqual([tester!.signInAs, tester!.signInId], ['Ana', user!.id]);
  const [finding] = session.findings;
  assert.equal(finding!.verification, 'Verified', finding!.verificationNote ?? '');
  assert.equal(state.confirmations, 3, 'after each replay');
  assert.match(finding!.steps[0]!, /signed in as Ana$/);
  assert.match(finding!.evidence.join('\n'), /Signed in as Ana: every start showed.*another build, SHA-256 d$/);
  assert.ok(!JSON.stringify(session).includes(ACCOUNT));
});

test('a sign-in that ends on the way gives no verdict, neither for the bug nor against it', async (context) => {
  const { rpc, signIn, run, state } = await setup(context);
  const { signIns } = await signIn('Ana');
  const [first] = (await run({ signInId: signIns[0]!.id })).findings;
  assert.match(first!.evidence.join('\n'), /the account itself was not checked/);
  state.lastsFor = state.confirmations + 1;
  const compared = await rpc('android.verify', { id: first!.id, apk: '/notes.apk' });
  assert.equal(compared.verification, 'Verification error');
  assert.match(compared.verificationNote!, /no longer works/);
  assert.equal(state.users.at(-1)!.owner, signIns[0]!.id);
  // On a corrected build an ended sign-in must not clear the bug, and a working one does.
  state.addsBy = 1;
  await rpc('regression.save', { id: first!.id, expectedText: '1' });
  const replay = async () => {
    const { verification } = await rpc('android.verify', { id: first!.id, apk: '/notes.apk' });
    const { regression } = await rpc('android.regression', { id: first!.id, apk: '/notes.apk' });
    return [verification, regression!.lastRun!.status];
  };
  state.lastsFor = 0;
  assert.deepEqual(await replay(), ['Verification error', 'Needs review']);
  state.lastsFor = Infinity;
  assert.deepEqual(await replay(), ['No longer reproduces', 'Passed']);
});

test('nobody can stand in for a user that was removed, and its device is deleted', async (context) => {
  const { rpc, signIn, run, listFiles } = await setup(context);
  const project = await signIn('Ana');
  const userId = project.signIns[0]!.id;
  const [finding] = (await run({ signInId: userId })).findings;
  await rpc('signIn.remove', { projectId: project.id, userId });
  assert.deepEqual(listFiles(), []);
  await signIn('Ana');
  await assert.rejects(rpc('android.verify', { id: finding!.id, apk: '/notes.apk' }), /was removed/);
  await assert.rejects(rpc('android.launch', { ...launch, signInId: userId }), /was removed/);
  await rpc('project.remove', { id: project.id });
  assert.deepEqual(listFiles(), []);
});

test('renewing keeps the user and refuses another account', async (context) => {
  const { rpc, signIn, state, listFiles } = await setup(context);
  const before = (await signIn('Ana', ACCOUNT)).signIns[0]!;
  const [oldFile] = listFiles();
  await sleep(2);
  const after = (await signIn('ana')).signIns;
  assert.deepEqual([after.length, after[0]!.id, after[0]!.name], [1, before.id, 'Ana']);
  assert.equal(state.accountTexts.at(-1), ACCOUNT, 'the known text is checked without being asked for');
  assert.equal(listFiles().length, 1);
  assert.notEqual(listFiles()[0], oldFile);
  await assert.rejects(signIn('Ana', 'ben@example.test'), /new user/);
  await rpc('android.signIn.cancel', {});
  assert.equal(listFiles().length, 1);
});

test('a user that is removed while it is renewed does not come back', async (context) => {
  const { rpc, signIn, state, listFiles } = await setup(context);
  const project = await signIn('Ana');
  await rpc('android.signIn.open', { apk: '/notes.apk', name: 'Ana' });
  state.whileSaving = async () => {
    await rpc('signIn.remove', { projectId: project.id, userId: project.signIns[0]!.id });
  };
  await assert.rejects(rpc('android.signIn.save', {}), /was removed meanwhile/);
  assert.deepEqual(listFiles(), []);
  // The window is gone, so the emulator is free at once.
  state.whileSaving = async () => {};
  assert.equal((await signIn('Ana')).signIns.length, 1);
  await assert.rejects(
    rpc('project.update', { id: project.id, patch: { url: 'http://localhost:3000' } }),
    /cannot be changed/,
  );
});

test('a file that cannot be deleted neither undoes a removal nor hides it', async (context) => {
  const { rpc, signIn, dataDir, listFiles } = await setup(context);
  const errors = context.mock.method(console, 'error', () => {});
  const project = await signIn('Ana');
  await signIn('Ben');
  const folder = join(dataDir, 'android-sign-ins');
  chmodSync(folder, 0o500);
  // A renewed or removed user stays that way, although the old file is stuck.
  await rpc('project.remove', { id: project.id });
  assert.equal((await rpc('app.bootstrap', {})).projects.length, 0);
  assert.equal(errors.mock.callCount(), 2, 'both were tried');
  chmodSync(folder, 0o700);
  assert.equal(listFiles().length, 2);
});

test('a cancel counts from the first moment', async (context) => {
  const { rpc, state } = await setup(context);
  const opening = assert.rejects(rpc('android.signIn.open', { apk: '/notes.apk' }), /cancelled/);
  await rpc('android.signIn.cancel', {});
  await opening;
  assert.equal(state.windows, 0);
  await rpc('android.signIn.open', { apk: '/notes.apk' });
});

test('the window takes the emulator until it is gone', async (context) => {
  const { rpc, state } = await setup(context);
  await rpc('android.signIn.closed', {});
  await assert.rejects(rpc('android.signIn.save', {}), /window is closed/);
  await rpc('android.signIn.open', { apk: '/notes.apk' });
  await assert.rejects(rpc('android.launch', launch), /using the emulator/);
  await assert.rejects(rpc('android.signIn.open', { apk: '/notes.apk' }), /using the emulator/);
  state.saveError = 'The app asks for a password when it starts again';
  await assert.rejects(rpc('android.signIn.save', {}), /asks for a password/);
  state.saveError = '';
  const closed = rpc('android.signIn.closed', {});
  assert.equal((await rpc('android.signIn.save', {})).signIns[0]!.name, 'User 1');
  await closed;
  await rpc('android.signIn.open', { apk: '/notes.apk' });
  state.closeWindow();
  await rpc('android.signIn.closed', {});
  await assert.rejects(rpc('android.signIn.save', {}), /window is closed/);
  await rpc('android.signIn.open', { apk: '/notes.apk' });
  await rpc('android.signIn.cancel', {});
  assert.equal((await rpc('app.bootstrap', {})).projects[0]!.signIns.length, 1);
});

test('a user comes with its local ports', async (context) => {
  const { rpc, signIn } = await setup(context);
  const { createServer } = await import('node:net');
  const server = createServer().listen(0, '127.0.0.1');
  context.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as { port: number };
  const [user] = (await signIn('Ana')).signIns;
  const other = { ...launch, signInId: user!.id, localPorts: [port] };
  await assert.rejects(rpc('android.launch', other), /saved with no local ports/);
  const online = { ...launch, signInId: user!.id, hasInternet: true };
  await assert.rejects(rpc('android.launch', online), /saved without internet/);
  await assert.rejects(rpc('android.signIn.open', { apk: '/notes.apk', localPorts: [1] }));
  for (const accountText of ['a', 'x'.repeat(101)]) await assert.rejects(rpc('android.signIn.save', { accountText }));
});

test('an engine removes old devices that nobody can open', async (context) => {
  const { signIn, dataDir, listFiles, engine } = await setup(context);
  await signIn('Ana');
  const [known] = listFiles();
  for (const name of ['old.sealed', 'new.sealed']) writeFileSync(join(dataDir, 'android-sign-ins', name), '');
  utimesSync(join(dataDir, 'android-sign-ins', 'old.sealed'), 1, 1);
  utimesSync(join(dataDir, 'android-sign-ins', known!), 1, 1);
  await engine.close();
  const next = await startEngine({ dataDir, harnesses: [] });
  await next.close();
  assert.ok(existsSync(join(dataDir, 'android-sign-ins', known!)));
  assert.deepEqual(new Set(listFiles()), new Set([known, 'new.sealed']));
});

test('a signed-in tester cannot sign out, but written steps can', async (context) => {
  const answers: string[] = [];
  const { signIn, run } = await setup(context, async (call) => {
    answers.push(await call('tap', { target: 'Log out' }));
    await call('tap', { target: 'Add' });
    await call('check_text', launch.journey!.check);
    await call('finish');
  });
  const [user] = (await signIn('Ana')).signIns;
  const explored = await run({ signInId: user!.id, journey: undefined, modelRef: SCRIPTED_MODEL_REF });
  assert.match(answers[0]!, /does not sign out/);
  assert.match(explored.review![0]!.text, /^Probe does not sign out.* Not used: Log out\.$/);
  assert.deepEqual(
    explored.findings.map(({ steps }) => steps.length),
    [3],
  );
  const journey = { ...launch.journey!, actions: [{ kind: 'tap' as const, target: 'Log out' }] };
  assert.equal((await run({ signInId: user!.id, journey })).findings.length, 1);
});

test('only a signed-in tester hears about the account, and is told to keep it', () => {
  const [signedOut, signedIn] = [false, true].map((isSignedIn) =>
    androidPromptFor({ isSignedIn, hasInternet: false }),
  ) as [string, string];
  assert.match(
    signedOut,
    /testing a signed-out Android development app in an isolated.*Do not sign in or handle secrets,/,
  );
  assert.match(signedIn, /signed in with a test account, in an isolated.*Do not sign out/);
  assert.doesNotMatch(signedIn, /signed-out|Do not sign in/);
});
