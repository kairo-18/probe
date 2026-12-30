// Android asks for a permission in a dialog of its own over the app, often at its first start. Probe reads only the app,
// so nothing could go on there. Everything the app asks for is granted instead, on a device that holds nothing private.
import { runOnDevice } from '../../../../../eval/android/ownership/adb-server.ts';
import type { Side } from '../../../../../eval/android/ownership/side.ts';

/** Before each start: clearing the data takes permissions back, and an update of the app can ask for new ones. */
export async function grantPermissions(side: Side, packageName: string) {
  const names = listMissingPermissions(await runOnDevice(side, ['shell', 'dumpsys', 'package', packageName]));
  if (names.length === 0) return;
  // Some cannot be granted this way. Then the app asks, as it would have.
  const grants = names.map((name) => `pm grant '${packageName}' '${name}' 2>/dev/null`);
  await runOnDevice(side, ['shell', `${grants.join('; ')}; true`]);
}

/** Only those that a person decides about. The names are chosen by the app, and become part of a command. */
export function listMissingPermissions(packageDump: string) {
  const [, list = ''] = packageDump.split(/^ *runtime permissions:\s*$/m);
  const names: string[] = [];
  for (const line of list.split(/\r?\n/).slice(1)) {
    const [, name, isGranted] = /^\s+([A-Za-z][\w.]*): granted=(true|false)\b/.exec(line) ?? [];
    if (!name) break;
    if (isGranted === 'false') names.push(name);
  }
  return names;
}
