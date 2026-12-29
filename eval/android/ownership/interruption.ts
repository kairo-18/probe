// Kills the owner of Probe's side without warning, during boot and during a replay, beside a neighbour that must not
// notice. The control does the same without a watchdog, and has to find orphans.
import { type ChildProcess, spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { areCallsPrivate, hasSeenBoth, readAdbCalls } from './adb-recorder.ts';
import { listsOnlyOwnDevice, runOnDevice, startServer } from './adb-server.ts';
import type { Checks } from './checks.ts';
import { startEmulator, waitForBoot } from './emulator.ts';
import type { OwnerTask } from './owner-task.ts';
import { listListeningPorts, listOwned, stopOwned } from './processes.ts';
import type { Side, SidePair } from './side.ts';
import { changesBetween, readState } from './side-state.ts';
import { waitUntil } from './wait-until.ts';
import { waitForCleanup } from './watchdog.ts';
import { pauseFor, work } from './work.ts';

type Moment = 'boot' | 'replay';
/** After the emulator itself runs, and far too early for Android to be up. */
const INTO_BOOT_MS = 4000;

export async function testInterruptions(
  { probe, neighbour }: SidePair,
  { apk, prepare }: { apk: string; prepare: (side: Side) => Promise<void> },
  checks: Checks,
) {
  await startServer(neighbour);
  await waitForBoot(neighbour, startEmulator(neighbour));
  const before = await readState(neighbour);
  for (const moment of ['boot', 'replay'] as const) {
    // A new folder each time, on the same ports: the second start also shows that they were given back.
    const side = { ...probe, folder: `${probe.folder}-${moment}` };
    await prepare(side);
    await interrupt(side, apk, moment, checks);
    checks.expectUnchanged(
      `neighbour is unchanged after the kill during ${moment}`,
      changesBetween(before, await readState(neighbour)),
    );
  }
  const unwatched = { ...probe, folder: `${probe.folder}-unwatched` };
  await prepare(unwatched);
  await showOrphans(unwatched, apk, checks);
}

export async function testDriverInterruption(
  side: Side,
  { apk, driver }: { apk: string; driver: NonNullable<OwnerTask['driver']> },
  checks: Checks,
) {
  await interrupt(side, apk, 'replay', checks, driver);
}

async function interrupt(side: Side, apk: string, moment: Moment, checks: Checks, driver: OwnerTask['driver'] = null) {
  const reportFile = path.join(path.dirname(side.folder), `cleanup-${moment}.json`);
  const owner = startOwner({ side, apk, reportFile, driver });
  try {
    await waitForMoment(owner, side, moment);
    await expectRunning(side, moment, checks, driver);
  } catch (error) {
    // Its watchdog has to be done before anybody else cleans up the same place.
    owner.kill('SIGKILL');
    await waitForCleanup(reportFile);
    throw error;
  }

  const killedAt = performance.now();
  owner.kill('SIGKILL');
  const report = await waitForCleanup(reportFile);
  checks.observations[`cleanupMs-${moment}`] = Math.round(performance.now() - killedAt);
  checks.expect(`the watchdog cleaned up after the kill during ${moment}`, report.stopped && report.removed);
  checks.expect(`no process is left after the kill during ${moment}`, (await listOwned(side.folder)).length === 0);
  checks.expect(`no port stays open after the kill during ${moment}`, await arePortsFree(side));
  checks.expect(`no file is left after the kill during ${moment}`, await isMissing(side.folder));
}

async function expectRunning(side: Side, moment: Moment, checks: Checks, driver: OwnerTask['driver']) {
  if (moment === 'boot') checks.expect('Android was not up yet at the kill during boot', !(await isBooted(side)));
  checks.expect(`the emulator ran at the kill during ${moment}`, await hasEmulator(side));
  if (driver) await expectOwnDriver(side, driver.node, checks);
}

/** Now, because the record goes away with the folder. */
async function expectOwnDriver(side: Side, node: string, checks: Checks) {
  checks.expect(
    'the driver ran at the kill',
    (await listOwned(side.folder)).some(({ program }) => program === node),
  );
  checks.expect('the private server lists the device of Probe alone at the kill', await listsOnlyOwnDevice(side));
  const calls = await readAdbCalls(side);
  checks.observations.adbCalls = calls;
  checks.expect('the recorder saw commands of the emulator and of the driver', hasSeenBoth(calls));
  checks.expect(
    'every recorded ADB command is for the private server and the device of Probe, and none restarts it',
    areCallsPrivate(calls, { starts: 1, stops: 0 }),
  );
}

function startOwner(task: OwnerTask) {
  work.signal.throwIfAborted();
  const owner = spawn(process.execPath, [path.join(import.meta.dirname, 'probe-owner.ts'), JSON.stringify(task)], {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: '/usr/bin:/bin' },
  });
  // It is a process of its own, which does not notice otherwise.
  work.signal.addEventListener('abort', () => owner.kill('SIGKILL'), { once: true });
  return owner;
}

async function waitForMoment(owner: ChildProcess, side: Side, moment: Moment) {
  const expected = moment === 'boot' ? 'booting' : 'replaying 2';
  for await (const line of createInterface({ input: owner.stdout! })) {
    if (line !== expected) continue;
    if (moment === 'replay') return;
    await waitUntil('the emulator', 30_000, () => hasEmulator(side));
    await pauseFor(INTO_BOOT_MS);
    return;
  }
  throw Error('The owner ended by itself');
}

async function isBooted(side: Side) {
  return (await runOnDevice(side, ['shell', 'getprop', 'sys.boot_completed']).catch(() => '')) === '1';
}

async function hasEmulator(side: Side) {
  return (await listOwned(side.folder)).some(({ program }) => path.basename(program).startsWith('qemu-system-'));
}

async function arePortsFree(side: Side) {
  const open = await listListeningPorts();
  const appiumPorts = [side.serverPort + 4, side.serverPort + 5];
  return ![side.serverPort, side.consolePort, side.consolePort + 1, side.grpcPort, ...appiumPorts].some((port) =>
    open.has(port),
  );
}

function isMissing(folder: string) {
  return access(folder).then(
    () => false,
    () => true,
  );
}

async function showOrphans(side: Side, apk: string, checks: Checks) {
  const owner = startOwner({ side, apk, reportFile: null, driver: null });
  await waitForMoment(owner, side, 'boot');
  owner.kill('SIGKILL');
  await waitUntil('the end of the owner', 5000, async () => owner.signalCode !== null);
  await pauseFor(3000);
  checks.expect('control: without a watchdog the emulator stays behind', await hasEmulator(side));
  checks.expect('the orphans of the control are gone', (await stopOwned(side.folder)).length === 0);
}
