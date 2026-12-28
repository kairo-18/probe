// The part of G1 that needs a real Android Studio and a person at a terminal. Only in a disposable standard account:
//   PROBE_ANDROID=1 ANDROID_HOME=... JAVA_HOME=... node eval/android/ownership/studio-check.ts --order studio-first \
//     --studio-app <Android Studio.app> --studio-sdk <folder> --appium <folder> --rows <results of run.ts> --out <file>
// Studio's server is only read. Adds one row, which belongs to the latest run in --rows. A setup that fails before
// Studio is asked for adds none and exits with 2. See report.md first.
import { appendFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { readProbeRevision } from '../probe-revision.ts';
import { SetupError } from '../setup-error.ts';
import { waitForScan } from './adb-server.ts';
import { Checks } from './checks.ts';
import { type StudioIdentity, describeError, outcomeOf, readRows } from './evidence.ts';
import { describeDriver, describeProbeSetup, digestFiles, digestRunner } from './identity.ts';
import { requireQuietHost } from './preflight.ts';
import { createRunFolder } from './run-folder.ts';
import { buildFixture, prepareTools } from './setup.ts';
import { describeSides, portsOfSlot, serialOf } from './side.ts';
import { bindToRun } from './studio-binding.ts';
import { controlProbe, prepareProbe } from './studio-probe.ts';
import { STUDIO_FORWARD_PORT, type StudioOrder, type StudioView, checkWithStudio } from './studio-steps.ts';
import { meetAfterSetup } from './studio-setup.ts';
import { confirmTestAccount, readAccount, requireOwnFolder, requireSuitableAccount } from './test-account.ts';
import {
  STUDIO_PORT,
  type StudioState,
  type TestStudio,
  adbOfStudio,
  readStudio,
  readStudioIdentity,
} from './test-studio.ts';
import { waitUntil } from './wait-until.ts';
import { startWatchdog, waitForCleanup } from './watchdog.ts';

const STUDIO_TIMEOUT_MS = 60_000;
const SCANNED_ADB_PORTS = Array.from({ length: 16 }, (_, index) => 5555 + index * 2);
const USAGE =
  'Usage: studio-check.ts --order studio-first|probe-first --studio-app <app> --studio-sdk <folder> --appium <folder> --rows <file> --out <file>';

process.exitCode = await check().catch((error: unknown) => {
  console.error(error instanceof SetupError ? error.message : describeError(error));
  return 2;
});
process.exit();

async function check() {
  const { order, ...options } = readOptions();
  const caseId = `studio-${order}`;
  const account = readAccount();
  requireSuitableAccount(account);
  const testStudio = { app: await requireOwnFolder(options.app), sdk: await requireOwnFolder(options.studioSdk) };
  const identity = await readStudioIdentity(testStudio);
  const bound = await findRun(options, caseId);

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  await confirmTestAccount((text) => terminal.question(text), account);
  const checks = new Checks();
  checks.requireConfirmed('the person states that this is a disposable test account without real devices', true);
  const ask = async (text: string) => (await terminal.question(`${text}\nType yes when so: `)).trim() === 'yes';
  const startedAt = performance.now();
  const result = await meetStudio({ options, testStudio, ask, checks }, order).finally(() => terminal.close());

  const totalMs = Math.round(performance.now() - startedAt);
  const outcome = outcomeOf(caseId, checks.results, {
    error: result.error,
    observations: checks.observations,
    totalMs,
  });
  const studio = result.adbProtocol ? { ...identity, adbProtocol: result.adbProtocol } : null;
  const common = { gate: 'G1', recordedAt: new Date().toISOString(), expected: 'passed' };
  const row = JSON.stringify({
    ...common,
    ...bound,
    buildDigest: result.buildDigest,
    ...outcome,
    studio: studio satisfies StudioIdentity | null,
  });
  await appendFile(options.out, row + '\n');
  console.log(row);
  return outcome.observed === 'passed' ? 0 : 1;
}

type Options = Omit<ReturnType<typeof readOptions>, 'order'>;

async function findRun({ rows, out, appium }: Options, caseId: string) {
  const setup = { ...(await describeProbeSetup()), ...(await describeDriver(appium)) };
  const [automated, studio] = [await readRows(rows), await readRows(out)];
  const [probeRevision, runnerDigest] = [await readProbeRevision(import.meta.dirname), await digestRunner()];
  return bindToRun({ automated, studio }, caseId, { setup, probeRevision, runnerDigest });
}

interface Encounter {
  options: Options;
  testStudio: TestStudio;
  ask: (text: string) => Promise<boolean>;
  checks: Checks;
}

/** Starts Probe's side in a folder of its own, and takes it away again whatever happens. */
async function meetStudio({ options, testStudio, ask, checks }: Encounter, order: StudioOrder) {
  const runFolder = await createRunFolder();
  const reportFile = `${runFolder}.cleanup.json`;
  const { pipe } = startWatchdog(runFolder, reportFile);
  const { probe } = describeSides(runFolder, 0, 5640);
  // Open to everything a wrong setting would reach. Here the settings have to do it alone.
  const side = { ...probe, devicePorts: [probe.consolePort + 1, ...SCANNED_ADB_PORTS], isWalled: false };
  const studio = watchStudio(testStudio, runFolder, serialOf(side));
  const prepare = async () => {
    // Before Studio is opened, in both orders: whatever runs now is not part of the test.
    await requireQuietHost(runFolder, [...portsOfSlot(side), STUDIO_FORWARD_PORT]);
    const tools = await prepareTools(runFolder, options);
    const apk = await buildFixture(tools);
    const buildDigest = await digestFiles([apk]);
    const driver = await prepareProbe(side, tools);
    return { buildDigest, probe: controlProbe(side, { tools, apk, driver }) };
  };
  const cleanUp = async () => {
    pipe.end();
    const report = await waitForCleanup(reportFile);
    return report.stopped && report.removed;
  };
  const meet = ({ probe: control }: Awaited<ReturnType<typeof prepare>>) =>
    checkWithStudio({ probe: control, studio, ask, checks, waitForScan }, order);
  const { error, ready } = await meetAfterSetup({ prepare, meet, cleanUp }, checks);
  return { error, buildDigest: ready.buildDigest, adbProtocol: studio.readProtocol() };
}

function watchStudio(testStudio: TestStudio, runFolder: string, probeSerial: string) {
  let latest: StudioState | null = null;
  const waitFor: StudioView['waitFor'] = async (what, isExpected) => {
    await waitUntil(what, STUDIO_TIMEOUT_MS, async () => {
      latest = await readStudio(testStudio, runFolder, probeSerial);
      return latest !== null && isExpected(latest);
    });
    return latest!;
  };
  const adbCommand = `${quote(adbOfStudio(testStudio))} -P ${STUDIO_PORT}`;
  return { app: testStudio.app, adbCommand, waitFor, readProtocol: () => latest?.inventory.protocol ?? null };
}

function quote(text: string) {
  return `'${text.replaceAll("'", String.raw`'\''`)}'`;
}

function readOptions() {
  const flags = parseFlags();
  const { PROBE_ANDROID, ANDROID_HOME: sdk, JAVA_HOME: javaHome } = process.env;
  if (PROBE_ANDROID !== '1') throw new SetupError('Android experiments are opt-in. Set PROBE_ANDROID=1');
  const { order, rows, out, appium, 'studio-app': app, 'studio-sdk': studioSdk } = flags;
  if ((order !== 'studio-first' && order !== 'probe-first') || !rows || !out || !appium || !app || !studioSdk) {
    throw new SetupError(USAGE);
  }
  if (path.resolve(rows) === path.resolve(out)) throw new SetupError('Studio rows go to a file of their own');
  if (!/^Android Studio[^/]*\.app$/.test(path.basename(app))) throw new SetupError(USAGE);
  if (!sdk || !javaHome) throw new SetupError('Set ANDROID_HOME and JAVA_HOME');
  const otherPlatformTools = path.resolve(studioSdk, 'platform-tools');
  return {
    order: order satisfies StudioOrder,
    rows: path.resolve(rows),
    out: path.resolve(out),
    appium: path.resolve(appium),
    app: path.resolve(app),
    studioSdk: path.resolve(studioSdk),
    sdk: path.resolve(sdk),
    javaHome: path.resolve(javaHome),
    otherPlatformTools,
  };
}

function parseFlags() {
  try {
    return parseArgs({
      options: {
        order: { type: 'string' },
        'studio-app': { type: 'string' },
        'studio-sdk': { type: 'string' },
        rows: { type: 'string' },
        out: { type: 'string' },
        appium: { type: 'string' },
      },
    }).values;
  } catch {
    throw new SetupError(USAGE);
  }
}
