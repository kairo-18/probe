// Only our own processes may ever be stopped. These tests use real processes, but no Android tools.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { access, copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { RUNNABLE, sidesOf } from '../ownership/cases.ts';
import { confineToThisMac } from '../ownership/confinement.ts';
import { type OwnerTask, requireOwnExperiment } from '../ownership/owner-task.ts';
import {
  findForeignTools,
  findOwned,
  listOwned,
  parseListeners,
  parseListeningPorts,
  parseNetstatPorts,
  parseProcesses,
  parseProgramFiles,
  stopOwned,
} from '../ownership/processes.ts';
import { createRunFolder, identifyFolder, isReportFile, isSameFolder } from '../ownership/run-folder.ts';
import { cloneJava } from '../ownership/setup.ts';
import { createFolders as createSideFolders, describeSides, environmentOf, javaHomeOf } from '../ownership/side.ts';
import { cleanUp, startWatchdog, waitForCleanup } from '../ownership/watchdog.ts';
import { runLanes } from '../ownership/work.ts';

let startedSleepers = 0;
const macOnly = { skip: process.platform !== 'darwin' && 'needs macOS' };

test('reads process, program and port lists', () => {
  assert.deepEqual(parseProcesses('  12   501 Tue Dec 22 20:18:28 2026     /a folder/adb\nnonsense\n'), [
    { pid: 12, uid: 501, startedAt: 'Tue Dec 22 20:18:28 2026', program: '/a folder/adb' },
  ]);
  const programs = parseProgramFiles('p12\nftxt\nn/run/adb\nftxt\nn/usr/lib/dyld\np13\nftxt\nn/bin/sh\n');
  assert.deepEqual(
    [...programs],
    [
      [12, '/run/adb'],
      [13, '/bin/sh'],
    ],
  );
  assert.deepEqual([...parseListeningPorts('p1\nf3\nn127.0.0.1:5037\nn[::1]:5554\nn*:80\n')], [5037, 5554, 80]);
  const listeners = parseListeners('p1\nf3\nn127.0.0.1:5037\nf4\nn[::1]:5037\np2\nf3\nn*:5037\nn*:80\n');
  assert.deepEqual([...listeners.get(5037)!], [1, 2]);
  assert.deepEqual([...listeners.get(80)!], [2]);
  const netstat = [
    'Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)',
    'tcp4       0      0  127.0.0.1.16100        *.*                    LISTEN',
    'tcp46      0      0  *.5640                 *.*                    LISTEN',
    'tcp6       0      0  ::1.5641               *.*                    LISTEN',
    'tcp4       0      0  127.0.0.1.5037         127.0.0.1.50000        ESTABLISHED',
  ];
  assert.deepEqual(parseNetstatPorts(netstat.join('\n')), [16_100, 5640, 5641]);
});

test('tells tools of the run from those of a developer', () => {
  const isForeign = (program: string) => findForeignTools([processOf(program)], '/tmp/run').length > 0;
  assert.ok(isForeign('/Users/dev/sdk/platform-tools/adb'));
  assert.ok(isForeign('sdk/platform-tools/adb'));
  assert.ok(isForeign('/Users/dev/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64'));
  assert.ok(isForeign('/Applications/Android Studio.app/Contents/MacOS/studio'));
  assert.ok(isForeign('/tmp/run-of-someone-else/adb'));
  assert.ok(!isForeign('/tmp/run/probe/sdk/platform-tools/adb'));
  assert.ok(isForeign('/Users/dev/sdk/emulator/crashpad_handler'));
  assert.ok(isForeign('/tmp/other-run/probe/sdk/platform-tools/adb-program'));
  assert.ok(!isForeign('/tmp/run/probe/sdk/platform-tools/adb-program'));
  assert.ok(!isForeign('/Applications/Other.app/Contents/crashpad_handler'));
});

test('stops every program of the folder, also a stubborn one, and nothing else', macOnly, async (context) => {
  const { folder, neighbourFolder } = await createFolders(context);
  const own = await startSleeper(context, folder);
  const stubborn = await startSleeper(context, folder, "process.on('SIGTERM', () => {});");
  // Names the folder in its arguments, but its file is elsewhere.
  const lookalike = await startSleeper(context, neighbourFolder, '', [path.join(folder, 'sleeper')]);
  assert.equal((await listOwned(folder)).length, 2);

  assert.deepEqual(await stopOwned(folder), []);
  assert.equal(own.signalCode, 'SIGTERM');
  assert.equal(stubborn.signalCode, 'SIGKILL');
  assert.equal(lookalike.exitCode ?? lookalike.signalCode, null);
});

test('the watchdog cleans up when its owner is killed', macOnly, async (context) => {
  const { folder, neighbourFolder } = await createFolders(context);
  const reportFile = folder + '.cleanup.json';
  context.after(() => rm(reportFile, { force: true }));
  const orphan = await startSleeper(context, folder);
  const bystander = await startSleeper(context, neighbourFolder);
  const module = path.join(import.meta.dirname, '../ownership/watchdog.ts');
  const owner = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `const { startWatchdog } = await import(${JSON.stringify(module)});
       startWatchdog(${JSON.stringify(folder)}, ${JSON.stringify(reportFile)});
       console.log('ready'); setInterval(() => {}, 1000);`,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  await once(owner.stdout, 'data');
  await assert.rejects(readFile(reportFile), 'nothing happens while the owner lives');

  owner.kill('SIGKILL');
  assert.deepEqual(await waitForCleanup(reportFile), { stopped: true, removed: true });
  assert.notEqual(orphan.signalCode, null);
  assert.equal(bystander.signalCode, null);
  await assert.rejects(access(folder));
  await access(neighbourFolder);
});

test('the watchdog also cleans up at a normal end', macOnly, async (context) => {
  const { folder } = await createFolders(context);
  const reportFile = folder + '.cleanup.json';
  context.after(() => rm(reportFile, { force: true }));
  startWatchdog(folder, reportFile).pipe.end();
  assert.deepEqual(await waitForCleanup(reportFile), { stopped: true, removed: true });
  await assert.rejects(access(folder));
});

test('a program that only ps names is never taken for ours, and never ignored either', () => {
  const inside = processOf('/tmp/run/adb');
  assert.deepEqual(findOwned([inside, processOf('/tmp/other/adb')], '/tmp/run'), [inside]);
  // Kept in the list, so that nothing counts as clean, but without the proof that a signal needs.
  const unproven = [
    { ...inside, isIdentified: false },
    { ...processOf('adb'), isIdentified: false },
  ];
  assert.deepEqual(findOwned(unproven, '/tmp/run'), unproven);
  assert.deepEqual(findOwned([{ ...inside, isIdentified: false, isOwnAccount: false }], '/tmp/run'), []);
});

test('a tool that only ps names is unclear for the cleanup and a stranger for the start, under each of its names', () => {
  const nameOnly = (program: string) => ({ ...processOf(program), isIdentified: false });
  const tools = [
    'adb',
    'adb-program',
    'platform-tools/adb-program',
    'qemu-system-aarch64',
    'emulator/crashpad_handler',
  ];
  for (const program of [...tools, 'crashpad_handler']) {
    assert.equal(findOwned([nameOnly(program)], '/tmp/run').length, 1, program);
    assert.equal(findForeignTools([nameOnly(program)], '/tmp/run').length, 1, program);
  }
  // A full path elsewhere is a stranger's, never ours. That also holds for a tool that ends while we look.
  const elsewhere = nameOnly('/Users/dev/sdk/platform-tools/adb');
  assert.deepEqual([findOwned([elsewhere], '/tmp/run'), findForeignTools([elsewhere], '/tmp/run')], [[], [elsewhere]]);
  for (const program of ['/Applications/Other.app/Contents/crashpad_handler', 'Other.app/crashpad_handler', 'node']) {
    assert.deepEqual(findOwned([nameOnly(program)], '/tmp/run'), [], program);
    assert.deepEqual(findForeignTools([nameOnly(program)], '/tmp/run'), [], program);
  }
});

test('only a folder of a run is ever cleaned up', macOnly, async (context) => {
  const { folder, neighbourFolder } = await createFolders(context);
  const nested = path.join(folder, 'case', 'probe-boot');
  await mkdir(nested, { recursive: true, mode: 0o700 });
  assert.equal((await identifyFolder(nested)).root, folder);
  const unrelated = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-unrelated-')));
  const unmarked = await realpath(await mkdtemp('/private/tmp/probe-g1-run.'));
  const link = path.join(folder, 'link');
  await symlink(unrelated, link);
  context.after(() => Promise.all([unrelated, unmarked].map((each) => rm(each, { recursive: true, force: true }))));
  for (const wrong of [
    unrelated,
    unmarked,
    link,
    `${folder}/../`,
    `${folder}/case/..`,
    '/',
    '/private/tmp',
    'relative',
  ]) {
    await assert.rejects(identifyFolder(wrong), Error, wrong);
  }
  assert.ok(isReportFile(folder + '.cleanup.json', folder));
  assert.ok(isReportFile(path.join(folder, 'case/cleanup-boot.json'), nested));
  for (const wrong of ['/private/tmp/x.json', path.join(folder, 'x.json'), neighbourFolder + '.cleanup.json']) {
    assert.ok(!isReportFile(wrong, folder) && !isReportFile(wrong, nested), wrong);
  }
  // The program itself, with its pipe closed at once.
  const module = path.join(import.meta.dirname, '../ownership/watchdog.ts');
  await writeFile(path.join(unrelated, 'keep'), '');
  for (const args of [
    [unrelated, unrelated + '.cleanup.json'],
    [unmarked, unmarked + '.cleanup.json'],
    [folder, path.join(unrelated, 'report.json')],
  ]) {
    assert.notEqual(spawnSync(process.execPath, [module, ...args], { input: '', encoding: 'utf8' }).status, 0);
  }
  await Promise.all([access(path.join(unrelated, 'keep')), access(unmarked), access(folder)]);
});

test(
  'a folder that was replaced is left alone, also when that happens while programs are stopped',
  macOnly,
  async (context) => {
    const { folder } = await createFolders(context);
    const moved = folder + '-moved';
    context.after(() => rm(moved, { recursive: true, force: true }));
    const identity = await identifyFolder(folder);
    const replace = async () => {
      await rename(folder, moved);
      await mkdir(folder, { mode: 0o700 });
      await copyFile(path.join(moved, '.probe-g1-run'), path.join(folder, '.probe-g1-run'));
      return [];
    };
    assert.deepEqual(await cleanUp(identity, replace), { stopped: true, removed: false });
    assert.equal(await isSameFolder(identity), false);
    let isStopCalled = false;
    const stop = async () => {
      isStopCalled = true;
      return [];
    };
    assert.deepEqual(await cleanUp(identity, stop), { stopped: false, removed: false });
    assert.equal(isStopCalled, false);
    await access(folder);
  },
);

test('a cleanup that fails says so at once, and a missing report counts as a failure', macOnly, async (context) => {
  const { folder } = await createFolders(context);
  const identity = await identifyFolder(folder);
  const fail = () => Promise.reject(Error('no'));
  assert.deepEqual(await cleanUp(identity, fail), { stopped: false, removed: false });
  assert.deepEqual(await cleanUp(identity, async () => [processOf('/x/adb')]), { stopped: false, removed: false });
  await access(folder);
  assert.deepEqual(await waitForCleanup(folder + '.cleanup.json', 0), { stopped: false, removed: false });
});

test('the owner accepts the exact side of its case, and refuses every other task', macOnly, async (context) => {
  const { folder } = await createFolders(context);
  const { plain, driven, driver, apk } = await createTasks(folder);
  const { side } = plain;
  await requireOwnExperiment(plain);
  await requireOwnExperiment({ ...plain, reportFile: path.join(folder, 'interruption/cleanup-boot.json') });
  await requireOwnExperiment({ ...driven, driver });
  const wrong: OwnerTask[] = [
    { ...plain, side: { ...side, folder: homedir() } },
    { ...plain, side: { ...side, folder } },
    { ...plain, side: { ...side, name: 'neighbour' } },
    { ...plain, side: { ...side, serverPort: 5037 } },
    // A port of the range, but of another case.
    { ...plain, side: { ...side, serverPort: driven.side.serverPort } },
    { ...plain, side: { ...side, grpcPort: side.grpcPort + 1 } },
    { ...plain, side: { ...side, netsimPort: 6402 } },
    { ...plain, side: { ...side, consolePort: 5640 } },
    { ...plain, side: { ...side, devicePorts: [...side.devicePorts, 5555] } },
    { ...plain, side: { ...side, isScanning: true } },
    { ...plain, side: { ...side, isWalled: false } },
    { ...plain, apk: folder + '/../app.apk' },
    { ...plain, apk: folder + '/interruption/../fixture/app.apk' },
    { ...plain, apk: path.join(folder, 'linked.apk') },
    { ...plain, apk: path.join(folder, 'missing.apk') },
    { ...plain, reportFile: '/private/tmp/report.json' },
    { ...plain, driver },
    driven,
    { ...driven, driver: { ...driver, node: '/bin/sh' } },
    { ...driven, driver: { ...driver, node: apk } },
    { ...driven, driver: { ...driver, node: path.join(driven.side.folder, 'linked-node') } },
    { ...driven, driver: { ...driver, javaHome: '/usr' } },
    { ...driven, driver: { ...driver, javaHome: path.join(side.folder, 'java') } },
    { ...driven, driver: { ...driver, javaHome: path.join(driven.side.folder, 'linked-java') } },
  ];
  for (const task of wrong) await assert.rejects(requireOwnExperiment(task), Error, JSON.stringify(task));
  // The program itself asks before it starts anything.
  const program = path.join(import.meta.dirname, '../ownership/probe-owner.ts');
  const task = JSON.stringify({ ...plain, side: { ...side, isWalled: false } });
  const result = spawnSync(process.execPath, [program, task], { input: '', encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not part of a run/);
});

test('a copy of Java runs behind the wall, and is found and stopped as ours', macOnly, async (context) => {
  const original = [process.env.JAVA_HOME, '/Applications/Android Studio.app/Contents/jbr/Contents/Home'].find(
    (home) => home && existsSync(path.join(home, 'bin/java')),
  );
  if (!original) return context.skip('needs a Java in JAVA_HOME or in Android Studio');
  const { folder } = await createFolders(context);
  const side = { ...describeSides(folder, 0, 5640).probe };
  await createSideFolders(side);
  const javaHome = javaHomeOf(side);
  await cloneJava(original, javaHome);
  const [java, wall] = [path.join(javaHome, 'bin/java'), confineToThisMac(side)];
  const options = { cwd: side.folder, env: { ...environmentOf(side), JAVA_HOME: javaHome } };
  const behindWall = (...command: string[]) => spawnSync('/usr/bin/sandbox-exec', ['-p', wall, ...command], options);
  assert.equal(behindWall(java, '--version').status, 0);
  assert.notEqual(behindWall('/bin/ls', homedir()).status, 0);

  const source = path.join(side.folder, 'Stay.java');
  await writeFile(
    source,
    'class Stay { public static void main(String[] a) throws Exception { System.out.println(1); Thread.sleep(60000); } }',
  );
  const child = spawn('/usr/bin/sandbox-exec', ['-p', wall, java, source], {
    ...options,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  context.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  const owned = await listOwned(side.folder);
  assert.deepEqual(
    owned.map(({ pid, program, isIdentified }) => [pid, program, isIdentified]),
    [[child.pid, java, true]],
  );
  assert.deepEqual(await stopOwned(side.folder), []);
  await assert.rejects(cloneJava(folder, path.join(folder, 'no-java')), /no bin\/java/);
  await assert.rejects(cloneJava('/nowhere', path.join(folder, 'nothing')), /not a folder/);
});

test('gives up all lanes together, and only returns when the last one has ended', async () => {
  const start = (isDisturbed: () => Promise<boolean>, breaks = false) => {
    const controller = new AbortController();
    const events: string[] = [];
    const slow = async () => {
      await sleep(5000, undefined, { signal: controller.signal }).catch(() => {});
      // An operation that was under way takes a moment to end.
      await sleep(50);
      events.push('slow lane ended');
    };
    const quick = async () => {
      if (breaks) throw Error('broken lane');
    };
    return { events, controller, done: runLanes([slow, quick], isDisturbed, { everyMs: 10, controller }) };
  };
  let looks = 0;
  const disturbed = start(async () => ++looks > 2);
  assert.equal((await disturbed.done).wasDisturbed, true);
  assert.deepEqual([disturbed.events, disturbed.controller.signal.aborted], [['slow lane ended'], true]);
  const blind = start(() => Promise.reject(Error('cannot look')));
  assert.equal((await blind.done).wasDisturbed, true);
  assert.equal(blind.events.length, 1);
  const broken = start(async () => false, true);
  await assert.rejects(broken.done, /broken lane/);
  assert.equal(broken.events.length, 1);
  const calm = await runLanes([async () => 1], async () => false, { everyMs: 10, controller: new AbortController() });
  assert.deepEqual(calm, { wasDisturbed: false, results: [1] });
});

function processOf(program: string) {
  return { pid: 1, startedAt: '', program, isIdentified: true, isOwnAccount: true };
}

/** One task of each kind, with empty files in the places of its programs, and links that lead out. */
async function createTasks(folder: string) {
  const apk = path.join(folder, 'fixture/app.apk');
  const ofCase = async (id: string, name: string) => {
    const side = {
      ...sidesOf(
        RUNNABLE.find((testCase) => testCase.id === id)!,
        folder,
      ).probe,
    };
    side.folder = path.join(folder, id, name);
    await mkdir(path.join(side.folder, 'java/bin'), { recursive: true, mode: 0o700 });
    await Promise.all(['node', 'java/bin/java'].map((file) => writeFile(path.join(side.folder, file), '')));
    return { side, apk, reportFile: null, driver: null };
  };
  await mkdir(path.dirname(apk));
  await writeFile(apk, '');
  const plain = await ofCase('interruption', 'probe-boot');
  const driven = await ofCase('driver-interruption', 'probe');
  const driver = { node: path.join(driven.side.folder, 'node'), javaHome: path.join(driven.side.folder, 'java') };
  await symlink('/bin/sh', path.join(driven.side.folder, 'linked-node'));
  await mkdir(path.join(driven.side.folder, 'linked-java/bin'), { recursive: true });
  await symlink('/bin/sh', path.join(driven.side.folder, 'linked-java/bin/java'));
  await symlink('/bin/sh', path.join(folder, 'linked.apk'));
  return { plain, driven, driver, apk };
}

async function createFolders(context: TestContext) {
  const folder = await createRunFolder();
  // One name begins with the other, which a careless comparison would mix up.
  const neighbourFolder = folder + '-of-neighbour';
  context.after(() => Promise.all([folder, neighbourFolder].map((each) => rm(each, { recursive: true, force: true }))));
  await mkdir(neighbourFolder);
  return { folder, neighbourFolder };
}

/** A copy of Node. Not named like an Android tool, which would end an experiment that runs at the same time. Resolves once it runs, so its signal handler is in place. */
async function startSleeper(
  context: TestContext,
  folder: string,
  extra = '',
  args: string[] = [],
): Promise<ChildProcess> {
  const program = path.join(folder, `sleeper-${startedSleepers++}`);
  await copyFile(process.execPath, program);
  const code = `${extra} console.log('ready'); setInterval(() => {}, 1000);`;
  const child = spawn(program, ['-e', code, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  context.after(() => child.kill('SIGKILL'));
  await once(child.stdout, 'data');
  return child;
}
