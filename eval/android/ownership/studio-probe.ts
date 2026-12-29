// Probe's side beside a real Studio: the same programs and helpers as in the automated cases, with an app and the driver.
import { homedir } from 'node:os';
import {
  askToConnect,
  hasEnded,
  killServer,
  listSeenBy,
  readInventory,
  startServer,
  tryForward,
  waitForOwnDevice,
} from './adb-server.ts';
import { type AdbCalls, areCallsPrivate, hasSeenBoth, readAdbCalls, startPhase } from './adb-recorder.ts';
import { listAnnounced } from './announcements.ts';
import { type DriverPrograms, openSession, startAppium } from './appium-session.ts';
import { startEmulator, waitForBoot } from './emulator.ts';
import { installAndLaunch } from './fixture-app.ts';
import { listListeningPorts, listOwned, stopOwned } from './processes.ts';
import { type Tools, prepareAppium, prepareServer, prepareSide } from './setup.ts';
import { type SideState, readState } from './side-state.ts';
import { type Side, homeOf, serialOf } from './side.ts';
import type { StudioState } from './test-studio.ts';
import { waitUntil } from './wait-until.ts';

export interface ProbeControl {
  serial: string;
  /** A port of its own, for the forwards of the test. */
  forwardPort: number;
  /** Server, emulator and app. */
  start: () => Promise<void>;
  isDefaultPortFree: () => Promise<boolean>;
  /** Restarts its own private server, never the one of Studio. */
  restartServer: () => Promise<void>;
  /** Whether nothing of it is left. */
  end: () => Promise<boolean>;
  read: () => Promise<SideState>;
  /** False when the port is taken. Never replaces a forward. */
  forward: (port: number) => Promise<boolean>;
  /** Opens, taps and closes the app through Appium. Whether all of it worked on the private server. */
  drive: () => Promise<boolean>;
  announcements: (studio: StudioState) => Promise<{ isOwnPrivate: boolean; isStudioFree: boolean }>;
  /** What a server with a key of its own finds when it may reach one port only: serial and state. */
  scanFor: (devicePort: number) => Promise<Record<string, string>>;
  readCalls: () => Promise<{ hasSeenBoth: boolean; arePrivate: boolean; phases: Record<string, AdbCalls> }>;
}

export function controlProbe(
  side: Side,
  { tools, apk, driver }: { tools: Tools; apk: string; driver: DriverPrograms },
): ProbeControl {
  let server: Awaited<ReturnType<typeof startServer>>;
  const forwardPort = side.serverPort + 6;
  return {
    serial: serialOf(side),
    forwardPort,
    start: async () => {
      server = await startServer(side);
      await waitForBoot(side, startEmulator(side));
      await installAndLaunch(side, apk);
    },
    isDefaultPortFree: async () => !(await listListeningPorts()).has(5037),
    restartServer: async () => {
      await killServer(side, server);
      server = await startServer(side);
      await askToConnect(side);
      await waitForOwnDevice(side);
    },
    end: async () => (await stopOwned(side.folder)).length === 0,
    read: () => readState(side),
    forward: (port) => tryForward(side, port, 7001),
    drive: () => driveFixture(side, driver),
    announcements: (studio) => compareAnnouncements(side, studio),
    scanFor: (devicePort) => scanForOne(side, tools, devicePort),
    readCalls: async () => {
      const phases = await readAdbCalls(side);
      // Its server starts twice here, and is stopped once in between.
      const arePrivate = areCallsPrivate(phases, { starts: 2, stops: 1 });
      return { hasSeenBoth: hasSeenBoth(phases), arePrivate, phases };
    },
  };
}

/** With the recorder in place before the emulator starts, because the emulator gives ADB commands too. */
export async function prepareProbe(side: Side, tools: Tools) {
  await prepareSide(side, tools);
  return prepareAppium(side, tools);
}

async function driveFixture(side: Side, driver: DriverPrograms) {
  const ports = { server: side.serverPort + 4, system: side.serverPort + 5 };
  const before = (await readInventory(side.serverPort)).forwards;
  await startPhase(side, 'driver');
  const appium = await startAppium(side, driver, ports.server);
  const session = await openSession(side, ports);
  await session.addItem();
  const hasCounted = (await session.readItems()) === 'Items: 2';
  const during = (await readInventory(side.serverPort)).forwards;
  await session.close();
  await startPhase(side, 'after-driver');
  const after = (await readInventory(side.serverPort)).forwards;
  appium.kill();
  await waitUntil('the end of Appium', 10_000, async () => hasEnded(appium));
  return hasCounted && during.length > before.length && after.join() === before.join();
}

/** Studio's emulator has to be in Studio's folder. Otherwise the search would have been in the wrong place. */
async function compareAnnouncements(side: Side, { emulator }: StudioState) {
  const [own, ofStudio, owned] = await Promise.all([
    listAnnounced(homeOf(side)),
    listAnnounced(homedir()),
    listOwned(side.folder),
  ]);
  const isOwned = (pid: number) => owned.some((found) => found.pid === pid);
  return {
    isOwnPrivate: own.length === 1 && own.every(isOwned),
    isStudioFree: ofStudio.includes(emulator.pid) && !ofStudio.some(isOwned),
  };
}

/** Behind the full wall and with one device port open. It only looks and gives the device no command. */
async function scanForOne(side: Side, tools: Tools, devicePort: number) {
  const control: Side = {
    ...side,
    folder: `${side.folder}-control`,
    serverPort: side.serverPort + 8,
    devicePorts: [devicePort],
    isScanning: true,
    isWalled: true,
  };
  await prepareServer(control, tools);
  return listSeenBy(control);
}
