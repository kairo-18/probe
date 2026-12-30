// Cleans up after an owner that can no longer do it. Runs on its own and holds the reading end of a pipe:
//   node watchdog.ts <folder of a run> <report file>
// When the pipe closes, for whatever reason, it stops what runs from the folder, removes the folder and reports.
import { spawn } from 'node:child_process';
import { link, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stopOwned } from './processes.ts';
import { type FolderIdentity, identifyFolder, isReportFile, isSameFolder } from './run-folder.ts';
import { detachVolumes } from './private-volume.ts';
import { waitUntil } from './wait-until.ts';

export interface CleanupReport {
  stopped: boolean;
  removed: boolean;
}

/** Closing `pipe` starts the cleanup. The end of this process closes it too. */
export function startWatchdog(folder: string, reportFile: string) {
  const watchdog = spawn(process.execPath, [import.meta.filename, folder, reportFile], {
    // Its own group, so that Ctrl-C in a terminal does not reach it.
    detached: true,
    stdio: ['pipe', 'ignore', 'ignore'],
    env: { PATH: '/usr/bin:/bin' },
  });
  watchdog.unref();
  // It may have refused and be gone. The missing report says so.
  watchdog.stdin.on('error', () => {});
  return { pipe: watchdog.stdin };
}

/** No report counts as a failed cleanup, so that the run can still write down what happened. */
export async function waitForCleanup(reportFile: string, timeoutMs = 30_000): Promise<CleanupReport> {
  let report: CleanupReport = { stopped: false, removed: false };
  const readReport = async () => {
    const text = await readFile(reportFile, 'utf8').catch(() => null);
    if (text !== null) report = JSON.parse(text) as CleanupReport;
    return text !== null;
  };
  await waitUntil('the cleanup', timeoutMs, readReport, null).catch(() => {});
  await rm(reportFile, { force: true });
  return report;
}

async function watch(folder: string, reportFile: string) {
  const identity = await identifyFolder(folder);
  if (!isReportFile(reportFile, folder)) throw Error('The report has to be next to the folder');
  for await (const _ of process.stdin);
  await writeReport(reportFile, await cleanUp(identity));
}

/** Something that will not stop may still use its files. Leave them for a person to look at. */
export async function cleanUp(identity: FolderIdentity, stop = stopOwned): Promise<CleanupReport> {
  const report = { stopped: false, removed: false };
  try {
    if (!(await isSameFolder(identity))) return report;
    report.stopped = (await stop(identity.folder)).length === 0;
    // Again, because stopping takes a while.
    if (!report.stopped || !(await isSameFolder(identity))) return report;
    // Their passphrase is gone with their owner. Deleting through a mounted one could fail half way.
    await removeWithVolumes(identity.folder);
    report.removed = true;
  } catch {
    // Reported as what was not done. Whoever waits must hear about it at once.
  }
  return report;
}

/** One can still be mounting: macOS does that in a process of its own, which does not end with the owner. */
async function removeWithVolumes(folder: string) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await detachVolumes(folder);
      return await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    } catch (error) {
      if (attempt === 5) throw error;
    }
    await sleep(1000);
  }
}

/** Appears as a whole, and never replaces a file that is there. */
async function writeReport(reportFile: string, report: CleanupReport) {
  const part = `${reportFile}.${process.pid}.part`;
  await writeFile(part, JSON.stringify(report), { flag: 'wx', mode: 0o600 });
  await link(part, reportFile).finally(() => rm(part, { force: true }));
}

const [, program, folder, reportFile] = process.argv;
if (program && path.resolve(program) === import.meta.filename) {
  if (!folder || !reportFile) throw Error('Pass a folder and a report file');
  await watch(folder, reportFile);
}
