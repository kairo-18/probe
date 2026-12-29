// The command itself, against a stand-in SDK made of shell scripts.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { GateRow } from '../manifest-gate.ts';
import { FILES, MANIFEST, PERMISSIONS, SIGNERS } from './sample-apk.ts';

const RUNNER = path.join(import.meta.dirname, '..', 'run.ts');
const ARCHITECTURE_SAMPLES = 'com.example.android.architecture.blueprints.main';

test('refuses to start without the opt-in, a known gate, tools or a known case', async (context) => {
  const setup = await standInSdk(context);
  const refusals: [string[], NodeJS.ProcessEnv, RegExp][] = [
    [['--gate', 'G0'], { PROBE_ANDROID: '' }, /opt-in/],
    [['--gate', 'G1'], {}, /not built yet/],
    [['--gate', 'G0'], { ANDROID_HOME: '' }, /Set ANDROID_HOME/],
    [['--gate', 'G0', '--apk', 'unknown=app.apk'], {}, /Use --apk/],
    [['--gate', 'G0', '--apk', 'loop=a.apk', '--apk', 'loop=b.apk'], {}, /once/],
    [['--gate', 'G0', '--private-folder'], {}, /^Usage/],
    [['--gate', 'G0', '/private-folder/app.apk'], {}, /^Usage/],
    [['--gate', 'G0', '--apk'], {}, /^Usage/],
  ];
  for (const [args, env, message] of refusals) {
    const result = setup.run(args, env);
    assertSafeRefusal(result, message);
  }
  await assert.rejects(readFile(setup.out));
});

test('refuses tools of another version', async (context) => {
  const setup = await standInSdk(context);
  await writeFile(path.join(setup.sdk, 'build-tools/36.0.0/source.properties'), 'Pkg.Revision=35.0.0\n');
  assertSafeRefusal(setup.run(['--gate', 'G0']), /build-tools 36\.0\.0, found 35\.0\.0/);
  assert.deepEqual(await setup.leftovers(), []);
});

test('checks every tool before it inspects anything, and cleans up', async (context) => {
  const faults: [string, (setup: StandIn) => Promise<unknown>, RegExp][] = [
    ['no Java', ({ java }) => rm(java), /Java in JAVA_HOME does not run/],
    ['Java that cannot run', ({ java }) => chmod(java, 0o644), /Java in JAVA_HOME does not run/],
    ['Java that fails', ({ java }) => writeProgram(java, 'echo /private-folder >&2; exit 1'), /does not run/],
    ['old Java', ({ java }) => writeProgram(java, 'echo "openjdk 11.0.2 2019-01-15"'), /Java 17 or later, found 11/],
    ['apkanalyzer that cannot run', ({ apkanalyzer }) => chmod(apkanalyzer, 0o644), /apkanalyzer is missing/],
    ['a folder as apkanalyzer', ({ apkanalyzer }) => replaceByFolder(apkanalyzer), /apkanalyzer is missing/],
    ['no apksigner', ({ apksigner }) => rm(apksigner), /apksigner\.jar is missing/],
    ['unreadable apksigner', ({ apksigner }) => chmod(apksigner, 0o000), /apksigner\.jar is missing/],
    ['a broken results file', ({ out }) => writeFile(out, 'private-folder\n'), /results file cannot be read/],
    ['no folder for results', ({ out }) => replaceByFolder(out), /results file cannot be read/],
  ];
  for (const [name, breakSetup, message] of faults) {
    await context.test(name, async (each) => {
      const setup = await standInSdk(each);
      await breakSetup(setup);
      assertSafeRefusal(setup.run(['--gate', 'G0', '--apk', 'architecture-samples=' + setup.apk]), message);
      assert.deepEqual(await setup.leftovers(), []);
    });
  }
});

test('an interrupted run leaves no copy of an APK behind', async (context) => {
  const setup = await standInSdk(context);
  const marker = path.join(path.dirname(setup.out), 'started');
  await writeProgram(setup.apkanalyzer, `touch "${marker}"; sleep 2`);
  const child = spawn(
    process.execPath,
    [RUNNER, '--gate', 'G0', '--apk', 'architecture-samples=' + setup.apk, '--out', setup.out],
    {
      env: setup.env,
      stdio: 'ignore',
    },
  );
  const exit = once(child, 'exit');
  while (!(await readFile(marker).catch(() => null))) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await setup.leftovers()).length, 1);
  child.kill('SIGTERM');
  assert.deepEqual(await exit, [143, null]);
  assert.deepEqual(await setup.leftovers(), []);
});

test('takes the command-line tools from their version folder, also with relative paths', async (context) => {
  const setup = await standInSdk(context);
  const tools = path.join(setup.sdk, 'cmdline-tools');
  await rename(path.join(tools, 'latest'), path.join(tools, '19.0'));
  await cp(path.join(tools, '19.0'), path.join(tools, 'latest'), { recursive: true });
  await writeFile(path.join(tools, 'latest/source.properties'), 'Pkg.Revision=20.0\n');
  await writeProgram(path.join(tools, 'latest/bin/apkanalyzer'), 'exit 1');
  const relative = { ANDROID_HOME: 'sdk', JAVA_HOME: 'java' };
  const result = setup.run(['--gate', 'G0', '--apk', 'architecture-samples=app.apk'], relative);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /architecture-samples +inspected/);

  await rm(path.join(tools, '19.0'), { recursive: true });
  assertSafeRefusal(setup.run(['--gate', 'G0']), /cmdline-tools 19\.0, found 20\.0/);
});

test('writes one line for each case, counts attempts and stays incomplete', async (context) => {
  const setup = await standInSdk(context);
  const args = ['--gate', 'G0', '--apk', 'architecture-samples=' + setup.apk];
  assert.equal(setup.run(args).status, 1);
  assert.equal(setup.run(args).status, 1);
  assert.deepEqual(await setup.leftovers(), []);
  const rows = await setup.rows();
  assert.ok(rows.every(({ probeRevision }) => /^[0-9a-f]{40}(-dirty)?$/.test(probeRevision)));
  assert.equal(rows.length, 14);
  const inspected = rows.filter(({ caseId }) => caseId === 'architecture-samples');
  assert.deepEqual(
    inspected.map(({ observed, run, attempt, deviations }) => [observed, run, attempt, ...deviations]),
    [
      ['inspected', 1, 1, 'unverified-provenance'],
      ['inspected', 2, 2, 'unverified-provenance'],
    ],
  );
  const others = rows.filter(({ caseId }) => caseId !== 'architecture-samples');
  assert.ok(others.every(({ observed, reason }) => observed === 'incomplete' && reason === 'artifact-missing'));
});

test('paths, signer names and tool errors stay out of the results', async (context) => {
  const setup = await standInSdk(context);
  const args = ['--gate', 'G0', '--apk', 'architecture-samples=' + setup.apk];
  setup.run(args);
  for (const [words, reason] of [
    ['DOES NOT VERIFY', 'signer-not-verified'],
    ['Exception in thread "main" com.android.apksig.apk.ApkFormatException: Malformed APK', 'signer-not-verified'],
    ['Error occurred during initialization of VM', 'signer-tool-failed'],
  ] as const) {
    await setup.failSigner(words);
    const { stdout, stderr } = setup.run(args);
    assert.match(stdout, new RegExp(`architecture-samples +incomplete ${reason}`));
    const written = (await readFile(setup.out, 'utf8')) + stdout + stderr;
    assert.doesNotMatch(written, /Jane|Secret|private-folder|DOES NOT VERIFY|Exception|VM|probe-android-/);
  }
});

type StandIn = Awaited<ReturnType<typeof standInSdk>>;

/** Wrong use and missing tools end with 2 and a message of our own. */
function assertSafeRefusal(
  { status, stdout, stderr }: { status: number | null; stdout: string; stderr: string },
  message: RegExp,
) {
  assert.equal(status, 2);
  assert.match(stderr, message);
  assert.equal(stdout, '');
  assert.doesNotMatch(stderr, /private-folder|\n\s+at |node:/);
}

async function standInSdk(context: TestContext) {
  const folder = await mkdtemp(path.join(tmpdir(), 'private-folder-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const sdk = path.join(folder, 'sdk');
  const javaHome = path.join(folder, 'java');
  const out = path.join(folder, 'results.jsonl');
  const apk = path.join(folder, 'app.apk');
  await writeFile(apk, 'sample bytes');
  await writeText(path.join(sdk, 'cmdline-tools/latest/source.properties'), 'Pkg.Revision=19.0\n');
  await writeText(path.join(sdk, 'build-tools/36.0.0/source.properties'), 'Pkg.Revision=36.0.0\n');
  const outputs = {
    print: MANIFEST.replace('org.example.app', ARCHITECTURE_SAMPLES),
    permissions: PERMISSIONS,
    list: FILES,
    signers: SIGNERS,
  };
  for (const [name, text] of Object.entries(outputs)) await writeText(path.join(folder, name), text);
  await writeProgram(path.join(sdk, 'cmdline-tools/latest/bin/apkanalyzer'), `cat "${folder}/$2"`);
  const java = path.join(javaHome, 'bin/java');
  const answerVersion = '[ "$1" = --version ] && echo "openjdk 21.0.6 2025-01-21" && exit 0';
  await writeProgram(java, `${answerVersion}\ncat "${folder}/signers"`);
  const apksigner = path.join(sdk, 'build-tools/36.0.0/lib/apksigner.jar');
  await writeText(apksigner, 'jar');
  const temporary = path.join(folder, 'temporary');
  await mkdir(temporary);
  const variables = { PROBE_ANDROID: '1', ANDROID_HOME: sdk, JAVA_HOME: javaHome, TMPDIR: temporary };
  const testEnv = { ...process.env, ...variables };
  return {
    sdk,
    java,
    apkanalyzer: path.join(sdk, 'cmdline-tools/latest/bin/apkanalyzer'),
    apksigner,
    apk,
    out,
    env: testEnv,
    leftovers: () => readdir(temporary),
    run: (args: string[], env: NodeJS.ProcessEnv = {}) =>
      spawnSync(process.execPath, [RUNNER, ...args, '--out', out], {
        encoding: 'utf8',
        cwd: folder,
        env: { ...testEnv, ...env },
      }),
    rows: async () =>
      (await readFile(out, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as GateRow),
    failSigner: (words: string) =>
      writeProgram(java, `${answerVersion}\necho '${words}' >&2; echo "${folder}" >&2; exit 1`),
  };
}

async function writeText(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

async function replaceByFolder(file: string) {
  await rm(file, { force: true });
  await mkdir(file);
}

async function writeProgram(file: string, script: string) {
  await writeText(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o755);
}
