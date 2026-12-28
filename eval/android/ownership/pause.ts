// Three minutes without a single command, with plain ADB and with an Appium session.
import { runOnDevice, startServer } from './adb-server.ts';
import type { Checks } from './checks.ts';
import { startEmulator, waitForBoot } from './emulator.ts';
import { ACTIVITY, PACKAGE, addItem, installAndLaunch, readCount, waitForCount } from './fixture-app.ts';
import type { Side } from './side.ts';
import { changesBetween, readState } from './side-state.ts';
import { pauseFor } from './work.ts';

export const PAUSE_MS = 180_000;

export async function testPause(side: Side, apk: string, checks: Checks) {
  await startServer(side);
  await waitForBoot(side, startEmulator(side));
  await installAndLaunch(side, apk);
  await addItem(side);
  await waitForCount(side, 2);

  const before = { state: await readState(side), app: await readAppState(side) };
  const pausedAt = performance.now();
  await pauseFor(PAUSE_MS);
  checks.observations.pausedMs = Math.round(performance.now() - pausedAt);
  const after = { state: await readState(side), app: await readAppState(side) };

  checks.expectUnchanged(
    'server, device and boot are the same after the pause',
    changesBetween(before.state, after.state),
  );
  checks.expect('the same app process is still in front', before.app.isInFront && isSame(before.app, after.app));
  checks.expect('the screen still shows 2 items', (await readCount(side)) === 2);
  await addItem(side);
  await waitForCount(side, 4);
  checks.expect('the next action works and counts once', (await readCount(side)) === 4);
}

export async function readAppState(side: Side) {
  const processId = await runOnDevice(side, ['shell', 'pidof', PACKAGE]);
  const activities = await runOnDevice(side, ['shell', 'dumpsys', 'activity', 'activities']);
  return { processId, isInFront: isActivityInFront(activities) };
}

export function isActivityInFront(activities: string) {
  return activities.split('\n').some((line) => /ResumedActivity[:=]/.test(line) && line.includes(ACTIVITY));
}

function isSame(before: unknown, after: unknown) {
  return JSON.stringify(before) === JSON.stringify(after);
}
