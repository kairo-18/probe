// Two ADB servers of different versions with one device each, started in both orders and stopped in both orders.
import type { ChildProcess } from 'node:child_process';
import {
  askToConnect,
  hasEnded,
  killServer,
  listSeenBy,
  listsOnlyOwnDevice,
  readInventory,
  startServer,
  tryForward,
  waitForOwnDevice,
  waitForScan,
} from './adb-server.ts';
import { listAnnounced } from './announcements.ts';
import type { Checks } from './checks.ts';
import { startEmulator, waitForBoot } from './emulator.ts';
import { listListeningPorts, listOwned, stopOwned } from './processes.ts';
import { type Side, type SidePair, homeOf, serialOf } from './side.ts';
import { type SideState, changesBetween, readState } from './side-state.ts';

interface RunningSide {
  side: Side;
  server: ChildProcess;
  emulator: ChildProcess;
}

export async function testCoexistence(sides: SidePair, first: 'probe' | 'neighbour', checks: Checks) {
  const [firstSide, secondSide] = first === 'probe' ? [sides.probe, sides.neighbour] : [sides.neighbour, sides.probe];
  const earlier = await startSide(firstSide);
  const before = await readState(earlier.side);
  const later = await startSide(secondSide);
  await waitForScan();
  checks.expectUnchanged('the first side is unchanged by the start of the second', await changesSince(before, earlier));
  const running = { probe: first === 'probe' ? earlier : later, neighbour: first === 'probe' ? later : earlier };
  await expectOnlyOwnDevices(running, checks, 'after both starts');

  for (const side of [sides.probe, sides.neighbour]) {
    checks.expect(
      `the ${side.name} emulator announces itself in its own home only`,
      (await listAnnounced(homeOf(side))).length === 1,
    );
  }
  await testForwards(running, checks);
  await testNeighbourRestart(running, checks);
  await testProbeRestart(running, checks);
  await testControls(running, checks);
  await testTeardown(earlier, later, checks);
}

async function startSide(side: Side): Promise<RunningSide> {
  const server = await startServer(side);
  const emulator = startEmulator(side);
  await waitForBoot(side, emulator);
  return { side, server, emulator };
}

async function changesSince(before: SideState, { side }: RunningSide) {
  return changesBetween(before, await readState(side));
}

async function expectOnlyOwnDevices(running: Record<Side['name'], RunningSide>, checks: Checks, when: string) {
  for (const { side } of Object.values(running)) {
    checks.expect(`${side.name} sees its own device and no other, ${when}`, await listsOnlyOwnDevice(side));
  }
}

async function testForwards({ probe, neighbour }: Record<Side['name'], RunningSide>, checks: Checks) {
  const [sharedPort, neighbourPort] = [probe.side.serverPort + 5, probe.side.serverPort + 6];
  checks.expect('probe forwards a port', await tryForward(probe.side, sharedPort, 7001));
  const probeState = await readState(probe.side);
  checks.expect('neighbour cannot take the same port', !(await tryForward(neighbour.side, sharedPort, 7001)));
  checks.expect('neighbour forwards another port', await tryForward(neighbour.side, neighbourPort, 7001));
  const neighbourState = await readState(neighbour.side);
  checks.expect('probe cannot take the port of neighbour', !(await tryForward(probe.side, neighbourPort, 7001)));
  checks.expectUnchanged('forwards of neighbour leave probe unchanged', await changesSince(probeState, probe));
  checks.expectUnchanged('forwards of probe leave neighbour unchanged', await changesSince(neighbourState, neighbour));
  checks.expect(
    'each server lists its own forward only',
    probeState.forwards.length === 1 && neighbourState.forwards.length === 1,
  );
}

/** The restarted server scans again while both devices run. Finding its own device proves that the scan happened. */
async function testNeighbourRestart(running: Record<Side['name'], RunningSide>, checks: Checks) {
  const { probe, neighbour } = running;
  const before = await readState(probe.side);
  await killServer(neighbour.side, neighbour.server);
  checks.expectUnchanged('stopping the server of neighbour leaves probe unchanged', await changesSince(before, probe));
  neighbour.server = await startServer(neighbour.side);
  await waitForOwnDevice(neighbour.side);
  await waitForScan();
  await expectOnlyOwnDevices(running, checks, 'after neighbour restarted its server');
  checks.expectUnchanged('the new scan of neighbour leaves probe unchanged', await changesSince(before, probe));
}

async function testProbeRestart(running: Record<Side['name'], RunningSide>, checks: Checks) {
  const { probe, neighbour } = running;
  const before = await readState(neighbour.side);
  await killServer(probe.side, probe.server);
  probe.server = await startServer(probe.side);
  await waitForScan();
  const found = (await readInventory(probe.side.serverPort)).devices.map(({ serial }) => serial);
  checks.expect('the new server of probe adopts nothing of neighbour', !found.includes(serialOf(neighbour.side)));
  checks.observations.probeServerFindsOwnDeviceByItself = found.includes(serialOf(probe.side));
  // What an emulator says to its server when it starts.
  if (found.length === 0) await askToConnect(probe.side);
  await waitForOwnDevice(probe.side);
  await expectOnlyOwnDevices(running, checks, 'after probe restarted its server');
  checks.expectUnchanged('a restart of probe leaves neighbour unchanged', await changesSince(before, neighbour));
}

/** Without these, "sees no other device" could also mean that the wall or the method hides them. */
async function testControls(running: Record<Side['name'], RunningSide>, checks: Checks) {
  const { probe, neighbour } = running;
  const wideRange = { ...neighbour.side, serverPort: probe.side.serverPort + 7 };
  const wide = await lookFrom(running, () => listSeenBy(wideRange, { ADB_LOCAL_TRANSPORT_MAX_PORT: '5700' }));
  const undefended = { ...probe.side, serverPort: probe.side.serverPort + 8, isScanning: true };
  const open = await lookFrom(running, () => listSeenBy(undefended));
  judgeControls({ probe: probe.side, neighbour: neighbour.side }, { wide, open }, checks);
}

interface Look {
  /** Serial and state of what the control found. */
  seen: Record<string, string>;
  /** What differs on each side afterwards. */
  changes: Record<Side['name'], string[]>;
}

export function judgeControls(sides: SidePair, { wide, open }: { wide: Look; open: Look }, checks: Checks) {
  checks.expect('control: a scan up to port 5700 finds the device of probe', serialOf(sides.probe) in wide.seen);
  checks.expect(
    'control: without ADB_EMU=0 the server of probe finds the device of neighbour',
    serialOf(sides.neighbour) in open.seen,
  );
  checks.observations.controlStates = { wideRange: wide.seen, undefended: open.seen };
  checks.observations.controlChanges = { wideRange: wide.changes, undefended: open.changes };
  for (const name of ['probe', 'neighbour'] as const) {
    checks.expectUnchanged(`control: the scan up to port 5700 leaves ${name} unchanged`, wide.changes[name]);
    checks.expectUnchanged(`control: the scan without ADB_EMU=0 leaves ${name} unchanged`, open.changes[name]);
  }
}

/**
 * A stranger that connects to a device may push its own server off it. The Studio check allows no such change, so it
 * has to show here first. A device that came back has another transport, and is measured only then.
 */
async function lookFrom(
  { probe, neighbour }: Record<Side['name'], RunningSide>,
  scan: () => ReturnType<typeof listSeenBy>,
): Promise<Look> {
  const before = { probe: await readState(probe.side), neighbour: await readState(neighbour.side) };
  const seen = await scan();
  await waitForScan();
  await waitForOwnDevice(probe.side);
  await waitForOwnDevice(neighbour.side);
  const changes = {
    probe: await changesSince(before.probe, probe),
    neighbour: await changesSince(before.neighbour, neighbour),
  };
  return { seen, changes };
}

async function testTeardown(earlier: RunningSide, later: RunningSide, checks: Checks) {
  await waitForOwnDevice(later.side);
  const before = await readState(later.side);
  const left = await stopOwned(earlier.side.folder);
  checks.expect(`stopping ${earlier.side.name} leaves none of its processes`, left.length === 0);
  await waitForScan();
  checks.expectUnchanged(
    `stopping ${earlier.side.name} leaves ${later.side.name} unchanged`,
    await changesSince(before, later),
  );
  await stopOwned(later.side.folder);
  const remaining = [...(await listOwned(earlier.side.folder)), ...(await listOwned(later.side.folder))];
  checks.expect('nothing runs at the end', remaining.length === 0 && hasEnded(later.emulator));
  const open = await listListeningPorts();
  const used = [earlier.side, later.side].flatMap((side) => [side.serverPort, side.consolePort, side.consolePort + 1]);
  checks.expect('all ports are free at the end', !used.some((port) => open.has(port)));
}
