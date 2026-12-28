// Stands in for Probe's engine and is killed on purpose. Started by interruption.ts:
//   node probe-owner.ts <JSON of OwnerTask>
// It starts its watchdog before anything else, then says on stdout how far it is.
import { startPhase } from './adb-recorder.ts';
import { startServer } from './adb-server.ts';
import { type DriverPrograms, openSession, startAppium } from './appium-session.ts';
import { startEmulator, waitForBoot } from './emulator.ts';
import { addItem, installAndLaunch, launchClean, waitForCount } from './fixture-app.ts';
import { type OwnerTask, requireOwnExperiment } from './owner-task.ts';
import { startWatchdog } from './watchdog.ts';

const task = JSON.parse(process.argv[2] ?? '') as OwnerTask;
await requireOwnExperiment(task);
if (task.reportFile) startWatchdog(task.side.folder, task.reportFile);
// When the experiment itself ends, its own watchdog takes over.
process.stdin.on('end', () => process.exit(1)).resume();

await startServer(task.side);
const emulator = startEmulator(task.side);
console.log('booting');
await waitForBoot(task.side, emulator);
await installAndLaunch(task.side, task.apk);
await (task.driver ? replayWithDriver(task.driver) : replayWithAdb());

async function replayWithAdb() {
  for (let attempt = 1; ; attempt++) {
    await launchClean(task.side);
    await addItem(task.side);
    await waitForCount(task.side, 2);
    console.log(`replaying ${attempt}`);
    await addItem(task.side);
    await waitForCount(task.side, 4);
  }
}

async function replayWithDriver(driver: DriverPrograms) {
  const ports = { server: task.side.serverPort + 4, system: task.side.serverPort + 5 };
  await startPhase(task.side, 'driver');
  await startAppium(task.side, driver, ports.server);
  const session = await openSession(task.side, ports);
  for (let attempt = 1; ; attempt++) {
    await session.addItem();
    console.log(`replaying ${attempt}`);
    await session.readItems();
  }
}
