// The Studio check without a Studio: who may confirm what, what counts as the test's own Studio, and all of its steps.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Inventory } from '../ownership/adb-server.ts';
import { Checks } from '../ownership/checks.ts';
import { requiredChecks } from '../ownership/required-checks.ts';
import type { ProbeControl } from '../ownership/studio-probe.ts';
import { meetAfterSetup } from '../ownership/studio-setup.ts';
import { SetupError } from '../setup-error.ts';
import { type StudioOrder, checkWithStudio } from '../ownership/studio-steps.ts';
import { confirmTestAccount, requireOwnFolder, requireSuitableAccount } from '../ownership/test-account.ts';
import { type StudioState, findDevice, findPrograms } from '../ownership/test-studio.ts';

const COMMAND = path.join(import.meta.dirname, '../ownership/studio-check.ts');
const PROBE = 'emulator-5640';
const OWN = 'emulator-5554';
const FORWARD = `${OWN} tcp:7100 tcp:7100`;
const EXPECTED = { app: '/home/Android Studio.app', sdk: '/home/sdk' };
const processOf = (pid: number, program: string) => ({
  pid,
  startedAt: 'a',
  program,
  isIdentified: true,
  isOwnAccount: true,
});
const STUDIO = processOf(1, '/home/Android Studio.app/Contents/MacOS/studio');
const SERVER = processOf(2, '/home/sdk/platform-tools/adb');
const EMULATOR = processOf(3, '/home/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64');

const deviceOf = (serial: string, state = 'device') => ({ serial, state, transportId: serial });

test('only a person at a terminal, in a standard account, can confirm, and only with the whole sentence', async () => {
  const account = { name: 'g1test', isAdmin: false, isInteractive: true };
  requireSuitableAccount(account);
  assert.throws(() => requireSuitableAccount({ ...account, isInteractive: false }), /in a terminal/);
  assert.throws(() => requireSuitableAccount({ ...account, isAdmin: true }), /administrator/);
  await confirmTestAccount(async (text) => {
    assert.ok(!text.includes('g1test'), 'the question must not contain the answer');
    return 'g1test is a disposable test account';
  }, account);
  for (const answer of ['', 'yes', 'g1test', 'other is a disposable test account']) {
    await assert.rejects(
      confirmTestAccount(async () => answer, account),
      /Not confirmed/,
    );
  }
});

test('the command refuses a script and has no flag to confirm with', () => {
  const run = (...extra: string[]) => {
    const folders = [
      '--studio-app',
      '/x/Android Studio.app',
      '--studio-sdk',
      '/x/sdk',
      '--appium',
      '/x/appium',
      '--rows',
      '/x/a',
      '--out',
      '/x/b',
    ];
    const env = { PATH: process.env.PATH, PROBE_ANDROID: '1', ANDROID_HOME: '/x', JAVA_HOME: '/x' };
    const input = 'someone is a disposable test account\nyes\nyes\n';
    return spawnSync(process.execPath, [COMMAND, '--order', 'studio-first', ...folders, ...extra], {
      env,
      input,
      encoding: 'utf8',
    });
  };
  const scripted = run();
  assert.equal(scripted.status, 2);
  assert.match(scripted.stderr, /A person has to run this in a terminal/);
  const withFlag = run('--test-account', 'someone');
  assert.equal(withFlag.status, 2);
  assert.match(withFlag.stderr, /^Usage/);
});

test('Studio and its SDK have to be in the home of the account, also behind a link', async (context) => {
  const parent = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-home-')));
  context.after(() => rm(parent, { recursive: true, force: true }));
  const home = path.join(parent, 'home');
  await mkdir(path.join(home, 'sdk'), { recursive: true });
  await mkdir(path.join(parent, 'shared'));
  await symlink(path.join(parent, 'shared'), path.join(home, 'link'));
  assert.equal(await requireOwnFolder(path.join(home, 'sdk'), home), path.join(home, 'sdk'));
  for (const folder of [path.join(parent, 'shared'), path.join(home, 'link'), path.join(home, 'missing')]) {
    await assert.rejects(requireOwnFolder(folder, home), /home of the test account/);
  }
});

test('accepts only the programs of the test, and waits for missing ones', () => {
  const own = processOf(9, '/run/probe/sdk/platform-tools/adb');
  const listeners = new Map([[5037, new Set([2])]]);
  const find = (processes: (typeof own)[], ports = listeners) =>
    findPrograms(EXPECTED, { processes, listeners: ports }, '/run');
  assert.deepEqual(find([STUDIO, SERVER, EMULATOR, own]), { studio: STUDIO, server: SERVER });
  assert.equal(find([SERVER]), null);
  // Only ps names it, which is no proof.
  assert.equal(find([{ ...STUDIO, isIdentified: false }, SERVER]), null);
  assert.equal(find([STUDIO, { ...SERVER, isIdentified: false }]), null);
  assert.equal(find([STUDIO], new Map()), null);
  assert.throws(() => find([STUDIO, SERVER, { ...own, program: '/Users/dev/sdk/platform-tools/adb' }]), /not part/);
  assert.throws(() => find([STUDIO, { ...SERVER, program: own.program }]), /default server is not/);
  assert.throws(() => find([STUDIO, { ...STUDIO, pid: 8 }, SERVER]), /more than one Studio/);
  assert.throws(() => find([STUDIO, SERVER], new Map([[5037, new Set([2, 5])]])), /two programs/);
});

test('refuses phones, second devices, foreign emulators and foreign forwards', () => {
  const find = (devices: Inventory['devices'], forwards: string[] = [], emulator = EMULATOR) =>
    findDevice(
      EXPECTED,
      { processes: [emulator], listeners: new Map([[5555, new Set([3])]]) },
      { protocol: '0029', devices, forwards },
      PROBE,
    );
  assert.deepEqual(find([deviceOf(OWN)], [FORWARD]), { emulator: EMULATOR, serial: OWN });
  assert.equal(find([]), null);
  assert.equal(find([deviceOf(OWN, 'offline')]), null);
  assert.equal(find([deviceOf('emulator-5556')]), null, 'nobody listens on its port');
  // Left for the steps, which report it as what it is.
  assert.equal(find([deviceOf(OWN), deviceOf(PROBE)])?.serial, OWN);
  for (const serial of ['R58M12ABCDE', '192.0.2.1:5555', 'emulator-5555', 'emulator-5586']) {
    assert.throws(() => find([deviceOf(serial)]), /unknown device/, serial);
    assert.throws(() => find([deviceOf(OWN), deviceOf(serial, 'unauthorized')]), /unknown device/, serial);
  }
  assert.throws(() => find([deviceOf(OWN)], ['phone tcp:1 tcp:1']), /unknown forward/);
  assert.throws(() => find([deviceOf(OWN)], [], { ...EMULATOR, program: '/opt/qemu-system-x' }), /not an emulator/);
});

interface Disturbance {
  skipped?: RegExp;
  after?: [RegExp, (world: World) => void];
  probe?: Partial<ProbeControl>;
}

interface World {
  state: StudioState;
  probeDevices: Inventory['devices'];
}

/** A person who does what is asked, unless `skipped` matches the request, and a Studio and a Probe that follow. */
async function meet(order: StudioOrder, disturb: Disturbance = {}) {
  const inventory = { protocol: '0029', devices: [deviceOf(OWN)], forwards: [] as string[] };
  const world: World = {
    state: { studio: STUDIO, server: SERVER, emulator: EMULATOR, serial: OWN, inventory },
    probeDevices: [deviceOf(PROBE)],
  };
  const requests: string[] = [];
  const ask = async (text: string) => {
    requests.push(text);
    if (disturb.skipped?.test(text)) return true;
    if (text.includes('tcp:7100')) world.state.inventory.forwards = [FORWARD];
    if (text.includes('kill-server')) {
      world.state.server = { ...SERVER, pid: 20 };
      world.state.inventory.forwards = [];
    }
    if (disturb.after?.[0].test(text)) disturb.after[1](world);
    return true;
  };
  const checks = new Checks();
  const probe: ProbeControl = {
    serial: PROBE,
    forwardPort: 16_106,
    isDefaultPortFree: async () => true,
    forward: async (port) => port !== 7100,
    drive: async () => true,
    announcements: async () => ({ isOwnPrivate: true, isStudioFree: true }),
    scanFor: async (port) => ({ [`emulator-${port - 1}`]: 'unauthorized' }),
    readCalls: async () => ({ hasSeenBoth: true, arePrivate: true, phases: {} }),
    start: async () => {},
    restartServer: async () => {},
    end: async () => true,
    read: async () => ({ protocol: '0029', devices: world.probeDevices, forwards: [], processes: [], bootId: 'one' }),
    ...disturb.probe,
  };
  const studio = {
    app: EXPECTED.app,
    adbCommand: `'${SERVER.program}' -P 5037`,
    waitFor: async (what: string, isExpected: (state: StudioState) => boolean) => {
      if (!isExpected(world.state)) throw Error(`Gave up waiting for ${what}`);
      return structuredClone(world.state);
    },
  };
  const error = await checkWithStudio({ probe, studio, ask, checks, waitForScan: async () => {} }, order).then(
    () => null,
    (caught: Error) => caught.message,
  );
  return { checks, requests, error };
}

test('both orders make exactly the checks that the verdict requires', async () => {
  for (const order of ['studio-first', 'probe-first'] as const) {
    const { checks, error } = await meet(order);
    assert.deepEqual([error, checks.failed()], [null, []]);
    const { person, measured } = requiredChecks(`studio-${order}`);
    const namesFrom = (source?: 'person') =>
      checks.results
        .filter((check) => check.source === source)
        .map(({ name }) => name)
        .sort();
    // studio-check.ts adds the statement before the steps and the cleanup after them.
    assert.deepEqual(namesFrom(), measured.filter((name) => name !== 'nothing of Probe is left').sort());
    assert.deepEqual(namesFrom('person'), person.filter((name) => !name.includes('states')).sort());
  }
});

test('a yes alone proves neither the forward nor the restart', async () => {
  assert.match((await meet('studio-first', { skipped: /tcp:7100/ })).error!, /waiting for the forward/);
  assert.match((await meet('probe-first', { skipped: /kill-server/ })).error!, /waiting for a new server/);
});

test('ends at the first sign of a leak, before the next request to the person', async () => {
  const show = (world: World) => world.state.inventory.devices.push(deviceOf(PROBE));
  const leak = await meet('probe-first', { after: [/tcp:7100/, show] });
  assert.deepEqual(leak.checks.failed(), ['Studio does not see the device of Probe, after both starts']);
  assert.ok(!leak.requests.some((text) => text.includes('kill-server')));
  const adopt = (world: World) => world.probeDevices.push(deviceOf('phone'));
  const adopted = await meet('studio-first', { after: [/tcp:7100/, adopt] });
  assert.deepEqual(adopted.checks.failed(), ['Probe sees only its own device, after both starts']);
});

test('a change on Probe’s side ends the check before the next request to the person', async () => {
  const cases: [StudioOrder, RegExp, string, RegExp][] = [
    ['probe-first', /tcp:7100/, 'Probe is unchanged by the start of Studio', /take a port of Probe/],
    ['studio-first', /Run the app/, 'a run from Studio leaves Probe unchanged', /kill-server/],
    ['studio-first', /kill-server/, 'that restart leaves Probe unchanged', /never asked/],
  ];
  for (const [order, moment, name, next] of cases) {
    const reconnect = (world: World) => (world.probeDevices = [{ ...deviceOf(PROBE), transportId: '9' }]);
    const { checks, error, requests } = await meet(order, { after: [moment, reconnect] });
    assert.match(error!, /first failure/);
    assert.deepEqual(checks.failed(), [`${name} (changed: devices)`]);
    assert.ok(!requests.some((text) => next.test(text)), name);
  }
});

test('a setup that fails leaves no result, and a meeting that fails leaves one', async () => {
  const meetWith = async (prepare: () => Promise<string>, meeting: () => Promise<void>, isClean = async () => true) => {
    const events: string[] = [];
    const checks = new Checks();
    const run = meetAfterSetup(
      {
        prepare,
        meet: async () => (events.push('met'), meeting()),
        cleanUp: async () => (events.push('cleaned'), isClean()),
      },
      checks,
    );
    const outcome = await run.then(
      ({ error }) => error,
      (error: unknown) => error,
    );
    return { outcome, events, checks: checks.results };
  };
  const fine = async () => {};
  const broken = async (): Promise<never> => {
    throw Error('Command failed: /Users/someone/javac');
  };
  const build = await meetWith(broken, fine);
  assert.ok(build.outcome instanceof SetupError);
  assert.equal(build.outcome.message, 'The setup failed: case-error: Error. No row was written');
  assert.deepEqual([build.events, build.checks], [['cleaned'], []]);
  const refuse = async (): Promise<never> => {
    throw new SetupError('Needs emulator 36.1.9, found none');
  };
  for (const cleanUp of [async () => false, () => Promise.reject(Error('no'))]) {
    const { outcome, events } = await meetWith(refuse, fine, cleanUp);
    assert.ok(outcome instanceof SetupError);
    assert.match(outcome.message, /^Needs emulator .* The cleanup failed too/);
    assert.deepEqual(events, ['cleaned']);
  }
  const prepare = async () => 'ready';
  const met = await meetWith(prepare, broken);
  assert.deepEqual([met.outcome, met.events], ['case-error: Error', ['met', 'cleaned']]);
  // Also when the failure in the meeting calls itself one of the setup.
  assert.equal(typeof (await meetWith(prepare, refuse)).outcome, 'string');
  const dirty = await meetWith(prepare, fine, async () => false);
  assert.deepEqual(dirty.checks, [{ name: 'nothing of Probe is left', isPassed: false }]);
});

test('every ADB command for the person names its program and its port', async () => {
  const commands = (await meet('studio-first')).requests
    .flatMap((text) => text.split('\n'))
    .filter((line) => /-server|forward --/.test(line));
  assert.equal(commands.length, 4);
  for (const command of commands) assert.ok(command.startsWith(`  '${SERVER.program}' -P 5037 `), command);
});

test('each finding of Probe’s side alone is enough to end the check', async () => {
  const findings: [Partial<ProbeControl>, RegExp][] = [
    [{ isDefaultPortFree: async () => false }, /default ADB port/],
    [{ announcements: async () => ({ isOwnPrivate: false, isStudioFree: true }) }, /in its own home/],
    [{ announcements: async () => ({ isOwnPrivate: true, isStudioFree: false }) }, /home of the account/],
    [{ forward: async () => true }, /cannot take the port of Studio/],
    [{ forward: async () => false }, /Probe forwards a port/],
    [{ drive: async () => false }, /the driver opens/],
    [{ scanFor: async () => ({}) }, /^control/],
    [{ scanFor: async () => ({ [OWN]: 'unauthorized', phone: 'device' }) }, /^control/],
    [{ readCalls: async () => ({ hasSeenBoth: false, arePrivate: true, phases: {} }) }, /the recorder saw/],
    [{ readCalls: async () => ({ hasSeenBoth: true, arePrivate: false, phases: {} }) }, /every recorded/],
    [{ end: async () => false }, /the end of Probe/],
  ];
  for (const [probe, expected] of findings) {
    const { checks, error } = await meet('probe-first', { probe });
    assert.ok(error, String(expected));
    assert.equal(checks.failed().length, 1, String(expected));
    assert.match(checks.failed().join(), expected);
  }
});
