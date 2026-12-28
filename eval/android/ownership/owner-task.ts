// What interruption.ts hands to probe-owner.ts, and the proof that it did.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { DriverPrograms } from './appium-session.ts';
import { RUNNABLE, sidesOf } from './cases.ts';
import { identifyFolder, isRealPathInside, isReportFile } from './run-folder.ts';
import type { Side } from './side.ts';

export interface OwnerTask {
  side: Side;
  apk: string;
  /** Null for the control that shows what stays behind without a watchdog. */
  reportFile: string | null;
  /** Replays through Appium instead of plain ADB. */
  driver: DriverPrograms | null;
}

/** Started by hand with other values, it would run programs and use ports that are not its own. */
export async function requireOwnExperiment({ side, apk, reportFile, driver }: OwnerTask) {
  const { root } = await identifyFolder(side.folder);
  // The app is built once for the run. The programs of the driver belong to the side.
  const programs = driver ? [driver.node, driver.javaHome, path.join(driver.javaHome, 'bin/java')] : [];
  const isInPlace = await Promise.all([
    isRealPathInside(apk, root),
    ...programs.map((file) => isRealPathInside(file, side.folder)),
  ]);
  const isReportInPlace = reportFile === null || isReportFile(reportFile, side.folder);
  if (!isSideOfCase(side, root, driver !== null) || !isInPlace.every(Boolean) || !isReportInPlace) {
    throw Error('The task is not part of a run');
  }
}

/** Every port, setting and the wall as cases.ts describes them. Only the folder has a name for each interruption. */
function isSideOfCase(side: Side, root: string, hasDriver: boolean) {
  const [caseId, folder = '', ...deeper] = path.relative(root, side.folder).split(path.sep);
  const testCase = RUNNABLE.find(({ id }) => id === caseId);
  if (!testCase || deeper.length > 0 || !/^probe(-(boot|replay|unwatched))?$/.test(folder)) return false;
  const expected = { ...sidesOf(testCase, root).probe, folder: side.folder };
  return isDeepStrictEqual(side, expected) && Boolean(testCase.needsAppium) === hasDriver;
}
