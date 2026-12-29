// An SDK folder for an emulator with a window. The wall keeps the emulator from running ADB, and in a window it would
// open a dialog about that, over the app. So it finds a stand-in there that does nothing, and links to everything else.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type Side, sdkOf } from '../../../../../eval/android/ownership/side.ts';

const LINKED = ['emulator', 'system-images', 'platforms'];
const STAND_IN = '#!/bin/sh\necho "Android Debug Bridge version 1.0.41"\n';

export async function createWindowSdk(side: Side) {
  const sdk = path.join(side.folder, 'window-sdk');
  const isNew = await mkdir(path.join(sdk, 'platform-tools'), { recursive: true, mode: 0o700 });
  if (!isNew) return sdk;
  for (const part of LINKED) await symlink(path.join(sdkOf(side), part), path.join(sdk, part));
  await writeFile(path.join(sdk, 'platform-tools', 'adb'), STAND_IN, { mode: 0o700 });
  return sdk;
}
