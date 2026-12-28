// The rules of the ownership experiment, without Android tools.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { spawnSync } from 'node:child_process';
import { askServer, parseDevices, parseForwards, readAnswer, readInventory } from '../ownership/adb-server.ts';
import {
  MARK_OF_EMULATOR,
  areCallsPrivate,
  countAdbCalls,
  readAdbCalls,
  recordAdbCalls,
  startPhase,
} from '../ownership/adb-recorder.ts';
import { RUNNABLE, portsOf, selectCases, sidesOf } from '../ownership/cases.ts';
import { Checks } from '../ownership/checks.ts';
import { judgeControls } from '../ownership/coexistence.ts';
import { confineAdb, confineToThisMac } from '../ownership/confinement.ts';
import { fingerprintFolders } from '../ownership/developer-files.ts';
import { describeError, outcomeOf } from '../ownership/evidence.ts';
import { findAddButton, findCount } from '../ownership/fixture-app.ts';
import { isActivityInFront } from '../ownership/pause.ts';
import { findConflict } from '../ownership/preflight.ts';
import { requiredChecks } from '../ownership/required-checks.ts';
import { adbOf, describeSides, environmentOf, portsOfSlot } from '../ownership/side.ts';
import { changesBetween } from '../ownership/side-state.ts';

const macOnly = { skip: process.platform !== 'darwin' && 'needs macOS' };
const RUNNER = path.join(import.meta.dirname, '../ownership/run.ts');

test('a case needs checks, and one failure or error is enough to fail it', () => {
  const details = { error: null, observations: {}, totalMs: 1 };
  assert.equal(outcomeOf('case', [], details).observed, 'failed');
  assert.equal(outcomeOf('case', [{ name: 'good', isPassed: true }], details).observed, 'passed');
  const mixed = outcomeOf(
    'case',
    [
      { name: 'good', isPassed: true },
      { name: 'bad', isPassed: false },
    ],
    details,
  );
  assert.deepEqual([mixed.observed, mixed.reason], ['failed', 'bad']);
  assert.equal(outcomeOf('case', [{ name: 'good', isPassed: true }], { ...details, error: 'broke' }).reason, 'broke');
});

test('an error of a tool is reduced to a code, because it can hold a path', () => {
  assert.equal(describeError(Error('Gave up waiting for the probe device')), 'Gave up waiting for the probe device');
  assert.equal(describeError(Error('Command failed: /Users/someone/sdk/adb')), 'case-error: Error');
  assert.equal(describeError(Error('The file /Users/someone is missing')), 'case-error: Error');
});

test('refuses to start beside other Android tools or on ports in use', () => {
  assert.equal(findConflict(0, new Set([80, 5000]), [16_100]), null);
  assert.match(findConflict(1, new Set(), [])!, /are running/);
  assert.match(findConflict(0, new Set([5037]), [])!, /5037/);
  assert.match(findConflict(0, new Set([5585]), [])!, /5585/);
  assert.match(findConflict(0, new Set([16_100]), [16_100])!, /16100/);
});

test('cases that run at the same time share no port, and only the first lane is inside the scanned range', () => {
  const all = RUNNABLE.flatMap(portsOf);
  assert.equal(new Set(all).size, all.length);
  // Also what netsimd would take, on both sides.
  const sides = RUNNABLE.flatMap((testCase) => Object.values(sidesOf(testCase, '/run')));
  assert.equal(new Set(sides.map(({ netsimPort }) => netsimPort)).size, sides.length);
  assert.ok(sides.every((side) => environmentOf(side).NETSIM_HCI_PORT === String(side.netsimPort)));
  assert.ok(sides.every(({ netsimPort, grpcPort }) => all.includes(netsimPort) && all.includes(grpcPort)));
  for (const testCase of RUNNABLE) {
    const { probe } = sidesOf(testCase, '/run');
    assert.ok(probe.consolePort > 5585 && probe.consolePort <= 5682 && probe.consolePort % 2 === 0);
  }
});

test('a side gets nothing from the shell, and never the default server', () => {
  const { probe, neighbour } = describeSides('/run', 0, 5640);
  const [own, other] = [environmentOf(probe), environmentOf(neighbour)];
  assert.equal(own.ANDROID_ADB_SERVER_PORT, String(probe.serverPort));
  assert.equal(own.ADB_EMU, '0');
  assert.ok(!('ADB_EMU' in other), 'the neighbour has to scan like a developer server');
  for (const name of ['HOME', 'TMPDIR', 'ANDROID_USER_HOME', 'ANDROID_AVD_HOME', 'ANDROID_HOME'] as const) {
    assert.ok(own[name]!.startsWith(probe.folder) && other[name]!.startsWith(neighbour.folder), name);
  }
  assert.ok(!JSON.stringify([own, other]).includes(process.env.HOME!));
});

test('the wall closes the default server and foreign emulators for every program', () => {
  const { probe, neighbour } = describeSides('/run', 0, 5640);
  for (const side of [probe, neighbour]) {
    assert.match(confineAdb(side), /\(deny network\*\)/);
    // The scan of the neighbour may reach the device of Probe. Otherwise the wall would hide a failure.
    assert.ok(confineAdb(side).includes(`localhost:${probe.consolePort + 1}`));
    assert.match(confineToThisMac(side), /deny network-outbound .*localhost:5554/);
    for (const profile of [confineAdb(side), confineToThisMac(side)]) {
      assert.match(profile, /deny network-outbound \(remote ip "localhost:5037"\)/);
      assert.match(profile, /deny network-bind \(local ip "\*:5037"\)/);
      assert.match(profile, /deny file-read-data file-write\* \(subpath "\/Users"\)/);
    }
  }
});

test('the wall holds: only listed ports, no network and no files outside', macOnly, async (context) => {
  const folder = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-wall-')));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const [listed, unlisted] = [await standInServer(context, {}), await standInServer(context, {})];
  const side = { ...describeSides(folder, 0, 5640).probe, folder, devicePorts: [listed] };
  const run = (profile: string, ...command: string[]) =>
    spawnSync('/usr/bin/sandbox-exec', ['-p', profile, ...command], { encoding: 'utf8', timeout: 10_000 });
  const connect = (profile: string, host: string, port: number) =>
    run(profile, '/usr/bin/nc', '-zv', '-G', '2', host, String(port));

  assert.equal(connect(confineAdb(side), '127.0.0.1', listed).status, 0);
  assert.match(connect(confineAdb(side), '127.0.0.1', unlisted).stderr, /not permitted/);
  assert.equal(connect(confineToThisMac(side), '127.0.0.1', unlisted).status, 0);
  // An address for documentation, which belongs to nobody.
  assert.match(connect(confineToThisMac(side), '192.0.2.1', 80).stderr, /not permitted/);
  for (const port of [5037, 5555]) {
    assert.match(connect(confineToThisMac(side), '127.0.0.1', port).stderr, /not permitted/);
  }
  for (const profile of [confineAdb(side), confineToThisMac(side)]) {
    assert.equal(run(profile, '/usr/bin/touch', path.join(folder, 'inside')).status, 0);
    assert.notEqual(run(profile, '/usr/bin/touch', folder + '-outside').status, 0);
    assert.notEqual(run(profile, '/bin/ls', homedir()).status, 0);
  }
});

test('names what changed on the other side, without values', () => {
  const device = { serial: 'emulator-5580', state: 'device', transportId: '1' };
  const before = { protocol: '0029', devices: [device], forwards: [], processes: ['1 /private/adb'], bootId: 'one' };
  assert.deepEqual(changesBetween(before, structuredClone(before)), []);
  const reconnected = { ...before, devices: [{ ...device, transportId: '2' }] };
  assert.deepEqual(changesBetween(before, reconnected), ['devices']);
  assert.deepEqual(changesBetween(before, { ...before, processes: [], bootId: 'two' }), ['processes', 'bootId']);
});

test('reads an ADB server over the plain protocol', async (context) => {
  const devices =
    'emulator-5580          device product:sdk model:sdk device:emu64a transport_id:3\nphone offline transport_id:4\n';
  const port = await standInServer(context, {
    'host:version': '0029',
    'host:devices-l': devices,
    'host:list-forward': 'emulator-5580 tcp:2 tcp:1\nemulator-5580 tcp:1 tcp:1\n',
  });
  assert.deepEqual(await readInventory(port), {
    protocol: '0029',
    devices: [
      { serial: 'emulator-5580', state: 'device', transportId: '3' },
      { serial: 'phone', state: 'offline', transportId: '4' },
    ],
    forwards: ['emulator-5580 tcp:1 tcp:1', 'emulator-5580 tcp:2 tcp:1'],
  });
  await assert.rejects(askServer(port, 'host:unknown'), /refused/);
  assert.equal(readAnswer(Buffer.from('OKAY0004ab')), undefined);
});

test('a device list with one unclear row is refused as a whole', () => {
  const good = 'emulator-5640 device transport_id:1\n';
  assert.deepEqual(parseDevices(''), []);
  assert.equal(parseDevices(good + 'phone unauthorized usb:1-1 transport_id:2\n').length, 2);
  const unclear = [
    'emulator-5580 offline\n',
    'emulator-5580\n',
    'emulator-5580 offline transport_id:\n',
    'emulator-5580 offline transport_id:2x\n',
    'emulator-5580 offline transport_id:2 transport_id:3\n',
    'emulator-5580 unheard-of transport_id:2\n',
    'phone no permissions; see [help] transport_id:2\n',
    'emulator-5580 offline transport_id:2',
    'emulator-5640 offline transport_id:2\n',
    'emulator-5580 offline transport_id:1\n',
  ];
  for (const row of unclear) assert.throws(() => parseDevices(good + row), /unclear list/, row);
  assert.throws(() => parseForwards('emulator-5580 tcp:1\n'), /unclear list/);
});

test('an answer without a valid length is no empty answer', async (context) => {
  for (const digits of ['zzzz', '00zz', '-001', '0x01', '    ']) {
    assert.throws(() => readAnswer(Buffer.from(`OKAY${digits}`)), /invalid length/, digits);
  }
  assert.throws(() => readAnswer(Buffer.from('OKAY0001ab')), /more than it announced/);
  assert.equal(readAnswer(Buffer.from('OKAY0000')), '');
  const answers = { 'host:version': '0029', 'host:devices-l': 'emulator-5580 offline\n', 'host:list-forward': '' };
  await assert.rejects(readInventory(await standInServer(context, answers)), /unclear list/);
  const noVersion = { ...answers, 'host:version': '', 'host:devices-l': '' };
  await assert.rejects(readInventory(await standInServer(context, noVersion)), /no valid version/);
});

test('the ports of a side include those of its server, device and helpers', () => {
  const { probe, neighbour } = describeSides('/run', 0, 5640);
  const ports = portsOfSlot(probe);
  for (const port of [probe.serverPort, probe.grpcPort, probe.netsimPort, neighbour.netsimPort, 5640, 5641]) {
    assert.ok(ports.includes(port));
    assert.match(findConflict(0, new Set([port]), ports)!, new RegExp(String(port)));
  }
});

/** Answers in two parts, as a real server may. */
async function standInServer(context: TestContext, answers: Record<string, string>) {
  const server = createServer((socket) => {
    socket.on('data', (request) => {
      const answer = answers[request.toString().slice(4)];
      if (answer === undefined) return void socket.end('FAIL0000');
      socket.write('OKAY' + answer.length.toString(16).padStart(4, '0'));
      setImmediate(() => socket.end(answer));
    });
  }).listen(0, '127.0.0.1');
  context.after(() => server.close());
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}

test('finds the count and exactly one button', () => {
  const button = '<node text="Add" resource-id="dev.probe.fixture:id/add" bounds="[10,20][30,60]" />';
  const screen = `<node text="Items: 12" resource-id="dev.probe.fixture:id/items" bounds="[0,0][9,9]" />${button}`;
  assert.equal(findCount(screen), 12);
  assert.equal(findCount(''), null);
  assert.deepEqual(findAddButton(screen), [10, 20, 30, 60]);
  assert.throws(() => findAddButton(screen + button));
  assert.throws(() => findAddButton(''));
});

test('knows whether the fixture is in front', () => {
  assert.ok(isActivityInFront('  topResumedActivity=ActivityRecord{1 u0 dev.probe.fixture/.MainActivity t9}'));
  assert.ok(!isActivityInFront('  Hist #0: ActivityRecord{1 u0 dev.probe.fixture/.MainActivity t9}'));
  assert.ok(!isActivityInFront('  ResumedActivity: ActivityRecord{1 u0 com.android.launcher/.Home t1}'));
});

/** The side that the lines below are recorded for. Its device is emulator-5600. */
const ASSIGNED = { serverPort: 16_130, consolePort: 5600 };

test('tells commands for the private server from all others', () => {
  const describe = (...lines: string[]) => {
    const { setup } = countAdbCalls(lines.join('\n') + '\n', ASSIGNED);
    return Object.fromEntries(Object.entries(setup ?? {}).filter(([, count]) => count > 0));
  };
  const cases: [string, Record<string, number>][] = [
    ['16130 -L tcp:16130 server nodaemon', { privateStarts: 1 }],
    ['5037 -P 16130 kill-server', { privateStops: 1 }],
    ['5037 -P 16130 -s emulator-5600 shell', { explicit: 1 }],
    ['5037 -s emulator-5600 -P16130 shell', { explicit: 1 }],
    ['16130 -e shell', { otherDevice: 1 }],
    ['16130 +emulator -e shell', { byEnvironment: 1, emulatorOnly: 1 }],
    ['16130 shell', { byEnvironment: 1, withoutSerial: 1 }],
    ['16130 -P 16130 devices', { explicit: 1 }],
    ['5037 devices', { elsewhere: 1 }],
    ['16130 -P5037 devices', { elsewhere: 1 }],
    ['16130 -s emulator-5600 -P 5037 shell', { elsewhere: 1 }],
    ['16130 -H otherhost -P 16130 devices', { elsewhere: 1 }],
    ['16130 -Hotherhost devices', { elsewhere: 1 }],
    ['16130 other-server devices', { elsewhere: 1 }],
    ['16130 -L tcp:5037 server nodaemon', { elsewhere: 1 }],
    ['16130 -L tcp:localhost:5037 devices', { elsewhere: 1 }],
    ['16130 -L tcp:5037 fork-server server --reply-fd 4', { elsewhere: 1 }],
    ['16130 -L tcp:16130 fork-server server --reply-fd 4', { changesServer: 1 }],
    ['16130 server nodaemon', { changesServer: 1 }],
    ['16130 kill-server', { byEnvironment: 1, changesServer: 1 }],
    ['16130 -P 16130 start-server', { explicit: 1, changesServer: 1 }],
    ['16130 -P 16130 connect', { explicit: 1, changesServer: 1, withoutSerial: 1 }],
    // Not understood.
    ['16130 -P 16130 -P 5037 devices', { unclear: 1 }],
    ['16130 -P 16130 -L tcp:16130 devices', { unclear: 1 }],
    ['16130 -L localfilesystem:x devices', { unclear: 1 }],
    ['16130 -P', { unclear: 1 }],
    ['16130 -s5 shell', { unclear: 1 }],
    ['16130 --new-option devices', { unclear: 1 }],
    ['16130 -s ? shell', { unclear: 1 }],
    ['16130', { unclear: 1 }],
  ];
  for (const [line, expected] of cases) assert.deepEqual(describe(line), expected, line);

  const good = countAdbCalls(
    '16130 -L tcp:16130 server nodaemon\n16130 +emulator -e shell\n# driver\n1 -P 16130 devices\n',
    ASSIGNED,
  );
  assert.deepEqual([good.setup?.byEnvironment, good.driver?.explicit], [1, 1]);
  assert.ok(areCallsPrivate(good, { starts: 1, stops: 0 }));
  assert.ok(!areCallsPrivate(good, { starts: 2, stops: 1 }));
  for (const line of ['5037 devices', '16130 --what', '16130 start-server', '1 -P 16130 kill-server']) {
    const bad = countAdbCalls(`16130 -L tcp:16130 server nodaemon\n# driver\n${line}\n`, ASSIGNED);
    assert.ok(!areCallsPrivate(bad, { starts: 1, stops: 0 }), line);
  }
});

test('a command for another device, or for none, is never private', () => {
  const isPrivate = (line: string) => {
    const calls = countAdbCalls(`16130 -L tcp:16130 server nodaemon\n# driver\n${line}\n`, ASSIGNED);
    return areCallsPrivate(calls, { starts: 1, stops: 0 });
  };
  const good = [
    '16130 -P 16130 -s emulator-5600 shell',
    '16130 -semulator-5600 -P16130 forward',
    '16130 -P 16130 -s emulator-5600 devices',
    '16130 +emulator -s emulator-5600 shell',
    '16130 +emulator -e shell',
    ...['devices', 'version', 'help', 'keygen', 'track-devices', 'host-features'].map(
      (word) => `16130 -P 16130 ${word}`,
    ),
  ];
  for (const line of good) assert.ok(isPrivate(line), line);
  const wrong = [
    ...['shell', 'forward', 'install', 'wait-for-device', 'get-state', 'emu'].map((word) => `16130 -P 16130 ${word}`),
    '16130 shell',
    '16130 +emulator shell',
    '16130 -P 16130 -d shell',
    '16130 -P 16130 -d devices',
    '16130 -P 16130 -e shell',
    '16130 -P 16130 -s emulator-5554 shell',
    '16130 -P 16130 -s emulator-56000 shell',
    '16130 -P 16130 -s emulator-5554 devices',
    '16130 -P 16130 -t 99 shell',
    '16130 -P 16130 -t99 shell',
    // Two that agree are as unclear as two that do not.
    '16130 -P 16130 -s emulator-5600 -s emulator-5600 shell',
    '16130 -P 16130 -s emulator-5600 -s emulator-5554 shell',
    '16130 -P 16130 -s emulator-5600 -e shell',
    '16130 -P 16130 -s emulator-5600 -d shell',
    '16130 -P 16130 -s emulator-5600 -t 1 shell',
    '16130 +emulator -e -e shell',
    '16130 +emulator -e -d shell',
    // The driver without its port, and the emulator with anything but the one command it is known for.
    '16130 -e shell',
    '16130 -P 16130 +emulator -e shell',
    '16130 +emulator -P 16130 -e shell',
    '16130 +emulator -e install',
    '16130 +emulator -d shell',
    '5037 +emulator -e shell',
  ];
  for (const line of wrong) assert.ok(!isPrivate(line), line);
});

test('the deliberate scans show what they change, under the names that the verdict requires', () => {
  const sides = describeSides('/run', 0, 5640);
  const unchanged = { probe: [] as string[], neighbour: [] as string[] };
  const judge = (changes: typeof unchanged) => {
    const checks = new Checks();
    const wide = { seen: { 'emulator-5640': 'unauthorized' }, changes: unchanged };
    judgeControls(sides, { wide, open: { seen: { 'emulator-5580': 'unauthorized' }, changes } }, checks);
    return checks;
  };
  for (const order of ['stand-in-probe-first', 'stand-in-neighbour-first']) {
    const required = requiredChecks(order).measured.filter((name) => name.startsWith('control: '));
    assert.deepEqual(
      judge(unchanged)
        .results.map(({ name }) => name)
        .sort(),
      required.sort(),
    );
  }
  assert.deepEqual(judge(unchanged).failed(), []);
  const churned = judge({ ...unchanged, neighbour: ['devices'] });
  assert.deepEqual(churned.failed(), [
    'control: the scan without ADB_EMU=0 leaves neighbour unchanged (changed: devices)',
  ]);
  assert.deepEqual(churned.observations.controlChanges, {
    wideRange: unchanged,
    undefended: { probe: [], neighbour: ['devices'] },
  });
});

test('a whole run needs Appium, and a part without the driver does not', () => {
  assert.equal(selectCases([], true).length, RUNNABLE.length);
  assert.throws(() => selectCases([], false), /need --appium/);
  assert.throws(() => selectCases(['pause', 'driver-pause'], false), /need --appium/);
  assert.deepEqual(
    selectCases(['pause', 'interruption'], false).map(({ id }) => id),
    ['interruption', 'pause'],
  );
  assert.throws(() => selectCases(['unknown'], true), /--case with one of/);
});

test('records options and command, passes everything on, and writes no payload', macOnly, async (context) => {
  const folder = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-recorder-')));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const side = { ...describeSides(folder, 0, 5640).probe, folder };
  await mkdir(path.dirname(adbOf(side)), { recursive: true });
  // Stands in for adb and shows what it was given.
  await writeFile(adbOf(side), '#!/bin/sh\nprintf "<%s>" "$@"\n', { mode: 0o700 });
  await recordAdbCalls(side);
  const call = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync(adbOf(side), args, { env: { ...environmentOf(side), ...env }, encoding: 'utf8' }).stdout;

  const secret = ['-P', String(side.serverPort), '-s', 'emulator-5640', 'shell', 'input', 'text', 'my secret'];
  assert.equal(call(secret), secret.map((word) => `<${word}>`).join(''));
  await startPhase(side, 'driver');
  call(['-s', 'emulator 1; secret', 'shell', 'id']);
  call(['devices'], { ADB_SERVER_SOCKET: 'tcp:5037' });
  call(['-L', 'tcp:5037', 'server', 'nodaemon']);
  await startPhase(side, 'emulator');
  call(['-e', 'shell', 'settings'], MARK_OF_EMULATOR);
  call(['-e', 'shell', 'settings']);
  call(['+emulator', '-e', 'shell']);
  const record = await readFile(path.join(folder, 'adb-calls.txt'), 'utf8');
  assert.ok(!record.includes('secret') && !record.includes(' input'));
  const { setup, driver, emulator } = await readAdbCalls(side);
  assert.deepEqual([emulator?.emulatorOnly, emulator?.otherDevice, emulator?.unclear], [1, 1, 1]);
  assert.deepEqual([setup?.explicit, setup?.unclear], [1, 0]);
  assert.deepEqual([driver?.unclear, driver?.elsewhere, driver?.byEnvironment], [1, 2, 0]);
});

test('notices any change to the files of the developer', async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-files-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'adbkey');
  await writeFile(file, 'secret');
  const read = () => fingerprintFolders({ folder, absent: path.join(folder, 'absent') });
  const before = await read();
  assert.equal(before.absent, 'missing');
  assert.deepEqual(await read(), before);
  await utimes(file, 1, 1);
  const touched = await read();
  assert.notEqual(touched.folder, before.folder);
  await rename(file, file + '2');
  assert.notEqual((await read()).folder, touched.folder);
});

test('the command refuses wrong use before it creates anything', () => {
  const run = (args: string[], env: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, [RUNNER, ...args], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  const tools = { PROBE_ANDROID: '1', ANDROID_HOME: '/nowhere', JAVA_HOME: '/nowhere' };
  const refusals: [string[], NodeJS.ProcessEnv, RegExp][] = [
    [[], {}, /opt-in/],
    [['--private-folder'], tools, /^Usage/],
    ...(process.platform === 'darwin' && process.arch === 'arm64'
      ? ([
          [[], tools, /^Usage/],
          [[], { PROBE_ANDROID: '1' }, /Set ANDROID_HOME/],
          [['--other-platform-tools', 'x', '--case', 'unknown'], tools, /--case with one of/],
          [['--other-platform-tools', 'x', '--case', 'driver-pause'], tools, /need --appium/],
          [['--other-platform-tools', 'x'], tools, /need --appium/],
        ] satisfies [string[], NodeJS.ProcessEnv, RegExp][])
      : []),
  ];
  for (const [args, env, message] of refusals) {
    const result = run(args, env);
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
  }
});
