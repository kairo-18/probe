// Drives the offline fixture with plain ADB, by its resource ID. It stands in for a replay: ownership is tested, not
// the replay itself.
import { runOnDevice } from './adb-server.ts';
import type { Side } from './side.ts';
import { waitUntil } from './wait-until.ts';

export const PACKAGE = 'dev.probe.fixture';
export const ACTIVITY = `${PACKAGE}/.MainActivity`;

export async function installAndLaunch(side: Side, apk: string) {
  // An incremental install would leave a helper process of ADB running next to the server.
  await runOnDevice(side, ['install', '--no-incremental', apk]);
  await runOnDevice(side, ['shell', 'svc', 'power', 'stayon', 'true']);
  await launchClean(side);
}

export async function launchClean(side: Side) {
  await runOnDevice(side, ['shell', 'pm', 'clear', PACKAGE]);
  await runOnDevice(side, ['shell', 'am', 'start', '-W', '-n', ACTIVITY]);
  await waitForCount(side, 0);
}

export async function addItem(side: Side) {
  const [left, top, right, bottom] = findAddButton(await readScreen(side));
  await runOnDevice(side, ['shell', 'input', 'tap', String((left + right) / 2), String((top + bottom) / 2)]);
}

export async function waitForCount(side: Side, expected: number) {
  await waitUntil(`${expected} items`, 30_000, async () => (await readCount(side)) === expected);
}

export async function readCount(side: Side) {
  return findCount(await readScreen(side));
}

/** The dump fails while the screen still moves. */
async function readScreen(side: Side) {
  return runOnDevice(side, ['exec-out', 'uiautomator', 'dump', '/dev/tty']).catch(() => '');
}

export function findCount(screen: string) {
  const count = /text="Items: (\d+)"/.exec(screen)?.[1];
  return count === undefined ? null : Number(count);
}

export function findAddButton(screen: string) {
  const nodes = [...screen.matchAll(/<node [^>]*>/g)].map(([node]) => node);
  const buttons = nodes.filter((node) => node.includes(`resource-id="${PACKAGE}:id/add"`));
  const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(buttons[0] ?? '');
  if (buttons.length !== 1 || !bounds) throw Error('The screen does not show exactly one add button');
  return bounds.slice(1).map(Number) as [number, number, number, number];
}
