// With internet, Google Play services on a fresh device fetches its settings and then starts itself anew, once, about
// 15 s after Android. Android then also ends every app that was using it, and that would look like a crash of the app.
import { setTimeout as sleep } from 'node:timers/promises';
import { runOnDevice } from '../../../../../eval/android/ownership/adb-server.ts';
import type { Side } from '../../../../../eval/android/ownership/side.ts';
import { work } from '../../../../../eval/android/ownership/work.ts';

const PROCESS = 'com.google.android.gms.persistent';
const [LONGEST_WAIT_MS, LOOK_MS] = [25_000, 500];

export const findGoogleProcess = (side: Side) => runOnDevice(side, ['shell', `pidof ${PROCESS} || true`]);

/** Goes on without it after a while: it may have started anew before anybody looked, or not reach Google. */
export async function waitForNewGoogleProcess(side: Side, first: string) {
  const deadline = Date.now() + LONGEST_WAIT_MS;
  while (Date.now() < deadline) {
    const current = await findGoogleProcess(side);
    if (current && current !== first) return;
    await sleep(LOOK_MS, undefined, { signal: work.signal });
  }
}

/** Whether Android ended the app only because of another one, by the last entry of its log about the app. */
export async function wasEndedWithAnother(side: Side, packageName: string) {
  return endedWithAnother(
    await runOnDevice(side, ['logcat', '-d', '-b', 'events', '-s', 'am_kill', 'am_crash']),
    packageName,
  );
}

export function endedWithAnother(log: string, packageName: string) {
  const about = log.split(/\r?\n/).filter((line) => line.includes(`,${packageName},`));
  return /am_kill.*,depends on provider /.test(about.at(-1) ?? '');
}
