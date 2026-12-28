// G1, device ownership. Opt-in, macOS on Apple silicon only, about five minutes:
//   PROBE_ANDROID=1 ANDROID_HOME=... JAVA_HOME=... node eval/android/ownership/run.ts --other-platform-tools <folder>
//     --appium <folder> [--case <id> ...] [--out <file>]
// --appium may be left out only when --case names cases without the driver.
// Exits with 0 when G1 passed, 1 when anything failed or is still pending, and 2 for wrong use or tools.
// It works on private copies in one temporary folder, and refuses to start beside other Android tools.
import { access, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readProbeRevision } from '../probe-revision.ts';
import { SetupError } from '../setup-error.ts';
import { CLEANUP_CASE, type CaseSetup, PENDING, RUNNABLE, UNPROVEN, portsOf, selectCases, sidesOf } from './cases.ts';
import { Checks } from './checks.ts';
import { developerFolders, fingerprintFolders } from './developer-files.ts';
import {
  type CaseOutcome,
  type G1Row,
  type RecordedRow,
  describeError,
  notRun,
  outcomeOf,
  readRows,
} from './evidence.ts';
import { describeDriver, describeProbeSetup, digestFiles, digestRunner } from './identity.ts';
import { findStranger, requireQuietHost } from './preflight.ts';
import { listListeningPorts, listOwned, stopOwned } from './processes.ts';
import { createRunFolder } from './run-folder.ts';
import { type Tools, buildFixture, prepareTools } from './setup.ts';
import { decideG1 } from './verdict.ts';
import { startWatchdog, waitForCleanup } from './watchdog.ts';
import { runLanes, work } from './work.ts';

const USAGE =
  'Usage: run.ts --other-platform-tools <folder> --appium <folder> [--case <id> ...] [--out <file>]. Without the driver cases, --appium can be left out';
const RESULTS = path.join(import.meta.dirname, '..', 'g1-results.jsonl');
const LOOK_AROUND_MS = 3000;

process.exitCode = await runGate().catch((error: unknown) => {
  console.error(error instanceof SetupError ? error.message : `The run failed unexpectedly: ${describeError(error)}`);
  return 2;
});
// Pipes of programs that are gone can keep Node waiting.
process.exit();

async function runGate() {
  const options = readOptions();
  const earlierRows = await readRows(options.out);
  // Before anything runs: a change to the files during the run would otherwise be named as what ran.
  const runnerDigest = await digestRunner();
  const probeRevision = await readProbeRevision(import.meta.dirname);
  const developer = developerFolders(options.sdk);
  const filesBefore = await fingerprintFolders(developer);
  const runFolder = await createRunFolder();
  const reportFile = `${runFolder}.cleanup.json`;
  const { pipe } = startWatchdog(runFolder, reportFile);
  const outcomes: CaseOutcome[] = [];
  let details = { setup: {} as Record<string, string>, buildDigest: null as string | null };
  try {
    await requireQuietHost(runFolder, options.cases.flatMap(portsOf));
    const tools = await prepareTools(runFolder, options);
    const setup = { tools, apk: await buildFixture(tools) };
    details = { setup: await describeSetup(tools), buildDigest: await digestFiles([setup.apk]) };
    outcomes.push(...(await runCases(options.cases, setup)));
  } finally {
    pipe.end();
    const report = await waitForCleanup(reportFile);
    const filesAfter = await fingerprintFolders(developer);
    outcomes.push(await checkCleanup({ runFolder, report, filesBefore, filesAfter }));
  }
  const run = Math.max(0, ...earlierRows.map(({ row }) => row.run)) + 1;
  const rows = toRows(outcomes, earlierRows, { run, ...details, probeRevision, runnerDigest });
  await appendFile(options.out, rows.map((row) => JSON.stringify(row) + '\n').join(''));
  return summarise(options.out, run, runnerDigest);
}

function readOptions() {
  const flags = parseFlags();
  const { PROBE_ANDROID, ANDROID_HOME: sdk, JAVA_HOME: javaHome } = process.env;
  if (PROBE_ANDROID !== '1') throw new SetupError('Android experiments are opt-in. Set PROBE_ANDROID=1');
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new SetupError('Needs a Mac with Apple silicon');
  if (!sdk || !javaHome) throw new SetupError('Set ANDROID_HOME and JAVA_HOME');
  if (!flags['other-platform-tools']) throw new SetupError(USAGE);
  const appium = flags.appium ? path.resolve(flags.appium) : null;
  return {
    sdk: path.resolve(sdk),
    javaHome: path.resolve(javaHome),
    otherPlatformTools: path.resolve(flags['other-platform-tools']),
    appium,
    cases: selectCases(flags.case, appium !== null),
    out: path.resolve(flags.out),
  };
}

function parseFlags() {
  try {
    return parseArgs({
      options: {
        'other-platform-tools': { type: 'string' },
        appium: { type: 'string' },
        case: { type: 'string', multiple: true, default: [] },
        out: { type: 'string', default: RESULTS },
      },
    }).values;
  } catch {
    throw new SetupError(USAGE);
  }
}

/** Someone may start Android Studio or an emulator meanwhile. Then the run ends at once and takes its devices away. */
async function runCases(cases: typeof RUNNABLE, setup: CaseSetup) {
  const lanes = [1, 2, 3].map((lane) => async () => {
    const outcomes: CaseOutcome[] = [];
    for (const testCase of cases.filter((candidate) => candidate.lane === lane)) {
      if (work.signal.aborted) break;
      outcomes.push(await runCase(testCase, setup));
    }
    return outcomes;
  });
  const isDisturbed = () => findStranger(setup.tools.runFolder);
  const { wasDisturbed, results } = await runLanes(lanes, isDisturbed, { everyMs: LOOK_AROUND_MS });
  if (wasDisturbed) throw new SetupError('Other Android tools were started. The run was given up');
  return results.flat();
}

async function runCase(testCase: (typeof RUNNABLE)[number], setup: CaseSetup) {
  const checks = new Checks();
  const startedAt = performance.now();
  const error = await testCase.run(sidesOf(testCase, setup.tools.runFolder), setup, checks).then(
    () => null,
    (caught: unknown) => describeError(caught),
  );
  const left = await stopOwned(path.join(setup.tools.runFolder, testCase.id));
  checks.expect('the case leaves no process', left.length === 0);
  const totalMs = Math.round(performance.now() - startedAt);
  const outcome = outcomeOf(testCase.id, checks.results, { error, observations: checks.observations, totalMs });
  console.log(testCase.id.padEnd(28), outcome.observed, outcome.reason ?? '');
  return outcome;
}

async function checkCleanup(state: {
  runFolder: string;
  report: { stopped: boolean; removed: boolean };
  filesBefore: Record<string, string>;
  filesAfter: Record<string, string>;
}) {
  const checks = new Checks();
  checks.expect('the watchdog of the run stopped everything', state.report.stopped);
  checks.expect('no process of the run is left', (await listOwned(state.runFolder)).length === 0);
  const isGone = await access(state.runFolder).then(
    () => false,
    () => true,
  );
  checks.expect('the run folder is gone', isGone);
  checks.expect('nobody listens on the default ADB port', !(await listListeningPorts()).has(5037));
  for (const [name, before] of Object.entries(state.filesBefore)) {
    checks.expect(`the developer's ${name} is unchanged`, before === state.filesAfter[name]);
  }
  return outcomeOf(CLEANUP_CASE, checks.results, { error: null, observations: {}, totalMs: 0 });
}

async function describeSetup({ appium, otherVersion }: Tools) {
  return {
    ...(await describeProbeSetup()),
    neighbourPlatformTools: otherVersion,
    ...(appium && (await describeDriver(appium))),
  };
}

function toRows(
  outcomes: CaseOutcome[],
  earlierRows: RecordedRow[],
  common: Pick<G1Row, 'run' | 'setup' | 'buildDigest' | 'probeRevision' | 'runnerDigest'>,
): G1Row[] {
  const missing = RUNNABLE.filter(({ id }) => !outcomes.some(({ caseId }) => caseId === id));
  const all = [
    ...outcomes,
    ...missing.map(({ id }) => notRun(id, 'not-part-of-this-run')),
    ...[...PENDING, ...UNPROVEN].map(({ id, reason }) => notRun(id, reason)),
  ];
  return all.map((outcome) => ({
    gate: 'G1',
    attempt: earlierRows.filter(({ row }) => row.caseId === outcome.caseId).length + 1,
    recordedAt: new Date().toISOString(),
    expected: 'passed',
    ...common,
    ...outcome,
  }));
}

/** Decides over the file, not over what is in memory, so that it says the same as evaluate.ts. */
async function summarise(file: string, run: number, runnerDigest: string) {
  const result = decideG1({ automated: await readRows(file), studio: [], runnerDigest, run });
  console.log(JSON.stringify(result));
  return result.verdict === 'passed' ? 0 : 1;
}
