// Runs a gate's simulation and writes its rows, always marked as simulated and always into a new file.
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, open, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readProbeRevision } from '../probe-revision.ts';
import { SetupError } from '../setup-error.ts';
import type { AttemptRow, GateId } from './attempt-row.ts';
import { SIMULATED_PLAN } from './completion/completion-simulation.ts';
import { SIMULATIONS, loadRules } from './registry.ts';
import { digestTools } from './tool-digest.ts';

interface Options {
  gate: GateId;
  out: string;
  fault: string | undefined;
  planFile: string | undefined;
}

export async function simulateGate(options: Options) {
  const { gate, fault, planFile } = options;
  const simulation = SIMULATIONS[gate];
  if (fault !== undefined && !simulation.faults.includes(fault)) {
    throw new SetupError(`Faults of ${gate}: ${simulation.faults.join(', ')}`);
  }
  if (gate !== 'G3') return runSimulation(options, null);
  if (!planFile) throw new SetupError('G3 needs --plan <new file> for its simulated plan');
  const text = JSON.stringify(SIMULATED_PLAN, null, 2) + '\n';
  await using plan = await open(planFile, 'wx').catch(outputError);
  try {
    await plan.writeFile(text);
    return await runSimulation(options, createHash('sha256').update(text).digest('hex'));
  } catch (error) {
    // Roll back only the plan we created, never a file that replaced it.
    const original = await plan.stat();
    const current = await lstat(planFile).catch(() => null);
    if (current?.ino === original.ino && current.dev === original.dev) await unlink(planFile);
    throw error;
  }
}

async function runSimulation({ gate, out, fault, planFile }: Options, planDigest: string | null) {
  const { setupKeys } = await loadRules(gate, planFile);
  const probeRevision = await readProbeRevision(import.meta.dirname).catch(() => {
    throw new SetupError('Needs Git and a checkout of Probe, to record its revision');
  });
  const toolDigest = await digestTools();
  const attempts = await runInScratchFolder((folder) => SIMULATIONS[gate].run(fault ?? null, folder));
  const startedAt = Date.now();
  const rows = attempts.map(({ caseId, attempt, evidence, buildDigest = null }, index): AttemptRow => ({
    gate,
    run: 1,
    caseId,
    attempt,
    // A millisecond apart, because the order of the passes counts in G3.
    recordedAt: new Date(startedAt + index).toISOString(),
    origin: 'simulated',
    probeRevision,
    toolDigest,
    // The simulation observes itself.
    collectorDigest: toolDigest,
    planDigest,
    buildDigest,
    setup: Object.fromEntries(setupKeys.map((key) => [key, 'simulated'])),
    evidence,
  }));
  await writeNew(out, rows.map((row) => JSON.stringify(row) + '\n').join(''));
  return { gate, fault: fault ?? null, attempts: rows.length };
}

function outputError(): never {
  throw new SetupError('An output file exists already or cannot be written');
}

export async function writeNew(file: string, text: string) {
  await writeFile(file, text, { flag: 'wx' }).catch(outputError);
}

async function runInScratchFolder<T>(use: (folder: string) => Promise<T>) {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-gate-'));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
