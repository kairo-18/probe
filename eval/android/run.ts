// Opt-in Android gate experiments. G0 reads final APKs: no device, no ADB, no emulator, no build.
//   PROBE_ANDROID=1 ANDROID_HOME=... JAVA_HOME=... node eval/android/run.ts --gate G0 --apk loop=./loop.apk [--apk ...] [--out file]
// Exits with 0 only when all seven builds were inspected as the plan names them, 1 when not, and 2 for wrong use or
// tools. See report.md for the builds.
import { rmSync } from 'node:fs';
import { access, appendFile, constants, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { constants as system, tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { type AndroidTools, findAndroidTools } from './android-tools.ts';
import { COHORT, type CohortCase, deviationsOf, findCase } from './cohort.ts';
import { inspectApk } from './inspect-apk.ts';
import {
  type GateRow,
  decideGate,
  exitCodeFor,
  nextRun,
  rejectSharedArtifacts,
  rejectionReason,
  reviewFlags,
} from './manifest-gate.ts';
import { readProbeRevision } from './probe-revision.ts';
import { SetupError } from './setup-error.ts';

const USAGE = 'Usage: run.ts --gate G0 --apk <case>=<file> [--apk ...] [--out <file>]';
const RESULTS = path.join(import.meta.dirname, 'results.jsonl');

// Never process.exit() on a failure: it would skip the removal of the scratch folder.
process.exitCode = await runGate().catch(reportFailure);

async function runGate() {
  const { artifacts, sdk, javaHome, out } = readOptions();
  const earlierRows = await readEarlierRows(out);
  const attempts = countAttempts(earlierRows);
  const run = nextRun(earlierRows);
  const probeRevision = await readProbeRevision(import.meta.dirname).catch(() => {
    throw new SetupError('Needs Git and a checkout of Probe, to record its revision');
  });
  await using scratch = await createScratchFolder();
  const tools = await findAndroidTools(sdk, javaHome, scratch.folder);

  const rows = [];
  for (const candidate of COHORT) {
    const apk = artifacts.get(candidate.id);
    if (!apk && candidate.role !== 'required') continue;
    const attempt = (attempts.get(candidate.id) ?? 0) + 1;
    rows.push({ ...(await inspectCase(candidate, apk, tools, scratch.folder)), run, attempt, probeRevision });
  }
  const checked = rejectSharedArtifacts(rows);
  await appendFile(out, checked.map((row) => JSON.stringify(row) + '\n').join(''));
  for (const { caseId, observed, reason, deviations, reviewFlags: flags } of checked) {
    console.log(caseId.padEnd(30), observed, [reason ?? flags, deviations].flat().join(' '));
  }
  const result = decideGate(checked);
  console.log(JSON.stringify({ run, ...result }));
  return exitCodeFor(result);
}

/** Only our own messages are shown. Any other error can hold a path, so it is reduced to its code. */
function reportFailure(error: unknown) {
  if (error instanceof SetupError) console.error(error.message);
  else console.error('The run failed unexpectedly:', (error as NodeJS.ErrnoException)?.code ?? 'no code');
  return 2;
}

function readOptions() {
  const { gate, apk, out } = parseFlags();
  const { PROBE_ANDROID, ANDROID_HOME: sdk, JAVA_HOME: javaHome } = process.env;
  if (PROBE_ANDROID !== '1') throw new SetupError('Android experiments are opt-in. Set PROBE_ANDROID=1');
  if (gate !== 'G0') throw new SetupError('Pass --gate G0. The other gates are not built yet');
  if (!sdk || !javaHome) throw new SetupError('Set ANDROID_HOME and JAVA_HOME');
  return { artifacts: readArtifacts(apk), sdk, javaHome, out: path.resolve(out) };
}

function parseFlags() {
  try {
    return parseArgs({
      options: {
        gate: { type: 'string' },
        apk: { type: 'string', multiple: true, default: [] },
        out: { type: 'string', default: RESULTS },
      },
    }).values;
  } catch {
    // The parser repeats the argument, which can be a path.
    throw new SetupError(USAGE);
  }
}

/** Holds private copies of the APKs, so it also has to go when the run is interrupted. */
async function createScratchFolder() {
  const folder = await realpath(await mkdtemp(path.join(tmpdir(), 'probe-android-')));
  const removeAndExit = (signal: 'SIGINT' | 'SIGTERM') => {
    rmSync(folder, { recursive: true, force: true });
    process.exit(128 + system.signals[signal]);
  };
  process.once('SIGINT', removeAndExit).once('SIGTERM', removeAndExit);
  return { folder, [Symbol.asyncDispose]: () => rm(folder, { recursive: true, force: true }) };
}

async function inspectCase(
  candidate: CohortCase,
  apk: string | undefined,
  tools: AndroidTools,
  scratchDir: string,
): Promise<Omit<GateRow, 'run' | 'attempt' | 'probeRevision'>> {
  const startedAt = performance.now();
  const inspection = apk ? await inspectApk(apk, tools, scratchDir) : { digest: null, facts: null, failure: null };
  const reason = rejectionReason(candidate, inspection);
  const { id, role, source, revision, variant, buildCommand } = candidate;
  return {
    gate: 'G0',
    caseId: id,
    role,
    setupId: tools.setupId,
    source,
    appRevision: revision,
    variant,
    buildCommand,
    deviations: inspection.digest ? deviationsOf(candidate, inspection.digest) : [],
    recordedAt: new Date().toISOString(),
    buildDigest: inspection.digest,
    expected: 'inspected',
    observed: reason ? 'incomplete' : 'inspected',
    reason,
    timingsMs: { inspect: Math.round(performance.now() - startedAt) },
    reviewFlags: inspection.facts ? reviewFlags(inspection.facts) : [],
    facts: inspection.facts,
  };
}

function readArtifacts(assignments: string[]) {
  const artifacts = new Map<string, string>();
  for (const assignment of assignments) {
    const separator = assignment.indexOf('=');
    const id = assignment.slice(0, separator);
    const file = assignment.slice(separator + 1);
    if (separator < 1 || !file || !findCase(id)) {
      const known = COHORT.map((candidate) => candidate.id).join(', ');
      throw new SetupError('Use --apk <case>=<file> with one of: ' + known);
    }
    if (artifacts.has(id)) throw new SetupError('Pass each case once: ' + id);
    artifacts.set(id, path.resolve(file));
  }
  return artifacts;
}

function countAttempts(rows: GateRow[]) {
  const attempts = new Map<string, number>();
  for (const { gate, caseId } of rows) {
    if (gate === 'G0') attempts.set(caseId, (attempts.get(caseId) ?? 0) + 1);
  }
  return attempts;
}

/** Also finds out now, not after the inspections, that the new rows cannot be written. */
async function readEarlierRows(file: string) {
  try {
    const text = await readFile(file, 'utf8').catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      await access(path.dirname(file), constants.W_OK);
      return null;
    });
    if (text === null) return [];
    await access(file, constants.W_OK);
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as GateRow);
  } catch {
    throw new SetupError('The results file cannot be read or written, or has a line that is not JSON');
  }
}
