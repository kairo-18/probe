// The build wrapper with harmless commands instead of a build. It needs the macOS sandbox, but no SDK.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';

const SCRIPT = path.join(import.meta.dirname, '../isolated-build.sh');
const options = { skip: process.platform !== 'darwin' };

test('refuses to work in a home folder or to build outside WORK', options, async (context) => {
  const { root, work, run } = await experiment(context);
  await symlink(homedir(), path.join(root, 'home-link'));
  await symlink(root, path.join(work, 'way-out'));
  const refusals: [string, NodeJS.ProcessEnv, RegExp][] = [
    [work, { WORK: homedir() }, /WORK has to be outside/],
    [work, { WORK: homedir().toLowerCase() }, /WORK has to be outside/],
    [work, { WORK: '/System/Volumes/Data' + homedir() }, /WORK has to be outside/],
    [work, { WORK: path.join(root, 'home-link') }, /WORK has to be outside/],
    [work, { WORK: '/' }, /WORK has to be outside/],
    [work, { WORK: path.join(root, 'none') }, /Not a folder: WORK/],
    [root, {}, /has to be in WORK/],
    [path.join(work, 'way-out'), {}, /has to be in WORK/],
    [path.join(work, '..'), {}, /has to be in WORK/],
    [work, { ANDROID_HOME: homedir() }, /ANDROID_HOME is/],
    [work, { EXTRA_PATH: root }, /EXTRA_PATH has to be in WORK/],
  ];
  for (const [folder, env, message] of refusals) {
    const result = run([folder, 'touch', 'started'], env);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, message);
  }
});

test('a build writes to WORK only, and runs no device tool', options, async (context) => {
  const { root, sdk, work, run } = await experiment(context);
  const shell = (script: string) => run([path.join(work, 'app'), '/bin/sh', '-c', script]).status;
  assert.equal(shell('node --version && touch built'), 0);
  assert.equal(shell('npm --version'), 0);
  assert.notEqual(shell(`touch "${root}/outside"`), 0);
  assert.notEqual(shell(`touch "${sdk}/build-tools/new"`), 0);
  assert.notEqual(shell(`ls "${homedir()}"`), 0);
  // The SDK's folder is a link, so the rule has to know the real path.
  assert.notEqual(shell('"$ANDROID_HOME/platform-tools/adb"'), 0);
  assert.equal(shell('cp "$ANDROID_HOME/platform-tools/adb" copy && ./copy'), 0, 'the stand-in itself works');
});

test('a link left by an earlier build does not lead out of WORK', options, async (context) => {
  const { root, work, run } = await experiment(context);
  const outside = path.join(root, 'outside');
  await writeFile(outside, 'mine');
  await mkdir(path.join(work, 'home/.gradle/init.d'), { recursive: true });
  await symlink(outside, path.join(work, 'home/.gradle/init.d/installed-ndk.init.gradle'));
  assert.notEqual(run([work, 'true']).status, 0);
  assert.equal(await readFile(outside, 'utf8'), 'mine');
});

async function experiment(context: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-isolated-')));
  context.after(() => rm(root, { recursive: true, force: true }));
  const [work, sdk, java, tools] = ['work', 'sdk', 'java', 'tools'].map((name) => path.join(root, name)) as [
    string,
    string,
    string,
    string,
  ];
  for (const folder of [path.join(work, 'app'), path.join(sdk, 'build-tools'), java, tools]) {
    await mkdir(folder, { recursive: true });
  }
  await writeFile(path.join(tools, 'adb'), '#!/bin/sh\nexit 0\n');
  await chmod(path.join(tools, 'adb'), 0o755);
  await symlink(tools, path.join(sdk, 'platform-tools'));
  const env = { ...process.env, WORK: work, ANDROID_HOME: sdk, JAVA_HOME: java, EXTRA_PATH: '' };
  return {
    root,
    work,
    sdk,
    run: (args: string[], changes: NodeJS.ProcessEnv = {}) =>
      spawnSync(SCRIPT, args, { encoding: 'utf8', env: { ...env, ...changes } }),
  };
}
