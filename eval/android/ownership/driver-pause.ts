// The pinned driver on Probe's side: does it stay on the private server, and does its session survive a pause?
import { areCallsPrivate, hasSeenBoth, readAdbCalls, startPhase } from './adb-recorder.ts';
import { listsOnlyOwnDevice, readInventory, startServer } from './adb-server.ts';
import { type DriverPrograms, openSession, startAppium } from './appium-session.ts';
import type { Checks } from './checks.ts';
import { startEmulator, waitForBoot } from './emulator.ts';
import { installAndLaunch } from './fixture-app.ts';
import { PAUSE_MS, readAppState } from './pause.ts';
import { listListeningPorts } from './processes.ts';
import type { SidePair } from './side.ts';
import { readState } from './side-state.ts';
import { pauseFor } from './work.ts';

interface DriverSetup {
  apk: string;
  driver: DriverPrograms;
}

export async function testDriver({ probe, neighbour }: SidePair, setup: DriverSetup, checks: Checks) {
  // A second server without a device is enough here: the question is whether the driver touches any server but its own.
  await startServer(neighbour, { ADB_EMU: '0' });
  const neighbourBefore = await readInventory(neighbour.serverPort);
  const server = await startServer(probe);
  await waitForBoot(probe, startEmulator(probe));
  await installAndLaunch(probe, setup.apk);
  const ports = { server: probe.serverPort + 4, system: probe.serverPort + 5 };
  checks.expect(
    'the private server lists the device of Probe alone, before the driver',
    await listsOnlyOwnDevice(probe),
  );
  await startPhase(probe, 'driver');
  await startAppium(probe, setup.driver, ports.server);

  const openedAt = performance.now();
  const session = await openSession(probe, ports);
  checks.observations.openSessionMs = Math.round(performance.now() - openedAt);
  await session.addItem();
  checks.expect('the driver taps and reads the fixture', (await session.readItems()) === 'Items: 2');
  await startPhase(probe, 'pause');
  await testDriverPause(probe, session, checks);
  await startPhase(probe, 'closing');

  const forwards = (await readInventory(probe.serverPort)).forwards;
  checks.expect(
    'the forward of the driver is on the private server',
    forwards.some((line) => line.includes(`tcp:${ports.system} `)),
  );
  await session.close();
  checks.expect(
    'closing the session removes its forwards',
    (await readInventory(probe.serverPort)).forwards.length === 0,
  );
  checks.expect(
    'the driver did not restart the private server',
    server.exitCode === null && server.signalCode === null,
  );
  const isNeighbourSame = JSON.stringify(neighbourBefore) === JSON.stringify(await readInventory(neighbour.serverPort));
  checks.expect('the other server is unchanged', isNeighbourSame);

  checks.expect(
    'the private server lists the device of Probe alone, after the driver',
    await listsOnlyOwnDevice(probe),
  );
  const calls = await readAdbCalls(probe);
  checks.observations.adbCalls = calls;
  checks.expect('the recorder saw commands of the emulator and of the driver', hasSeenBoth(calls));
  checks.expect(
    'every recorded ADB command is for the private server and the device of Probe, and none restarts it',
    areCallsPrivate(calls, { starts: 1, stops: 0 }),
  );
  // Says little: the wall would have stopped such a server anyway. The Studio check looks without that part of it.
  checks.expect(
    'nobody listens on the default ADB port, which the wall also closes',
    !(await listListeningPorts()).has(5037),
  );
}

type Session = Awaited<ReturnType<typeof openSession>>;

async function testDriverPause(probe: SidePair['probe'], session: Session, checks: Checks) {
  const before = { app: await readAppState(probe), bootId: (await readState(probe)).bootId };
  checks.expect('the fixture is in front before the pause', before.app.isInFront);
  const pausedAt = performance.now();
  await pauseFor(PAUSE_MS);
  checks.observations.pausedMs = Math.round(performance.now() - pausedAt);
  // The session answers first: a new one would hide that the old one was lost.
  checks.expect('the session still answers after the pause', (await session.readItems()) === 'Items: 2');
  const after = { app: await readAppState(probe), bootId: (await readState(probe)).bootId };
  checks.expect('app and boot are the same after the pause', JSON.stringify(before) === JSON.stringify(after));
  await session.addItem();
  checks.expect('the next action of the driver counts once', (await session.readItems()) === 'Items: 4');
}
