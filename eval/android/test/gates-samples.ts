// Evidence for the tests of G2 to G6: simulated rows, and the same rows as they would look if everything were in order.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AttemptRow, GateId } from '../gates/attempt-row.ts';
import type { Context } from '../gates/decide.ts';
import { SIMULATIONS } from '../gates/registry.ts';

export const TOOLS = 'a'.repeat(64);
export const COLLECTOR = 'c'.repeat(64);
export const SETUP_VALUE = 'version 1';
const STARTED_AT = Date.parse('2027-01-02T00:00:00.000Z');

/** Everything a real pass would need. No file and no command of the tools can bring this about today. */
export const APPROVED: Context = {
  toolDigest: TOOLS,
  reviewedCollectors: [COLLECTOR],
  prerequisite: { isPassed: true, setup: { os: SETUP_VALUE }, finishedAt: '2027-01-01T00:00:00.000Z' },
};

interface Options {
  gate: GateId;
  setupKeys: string[];
  fault?: string;
  planDigest?: string;
}

export async function makeRows<Evidence>({ gate, setupKeys, fault, planDigest }: Options) {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-gate-test-'));
  try {
    const attempts = await SIMULATIONS[gate].run(fault ?? null, folder);
    return attempts.map(({ caseId, attempt, evidence, buildDigest = null }, index): AttemptRow<Evidence> => ({
      gate,
      run: 1,
      caseId,
      attempt,
      recordedAt: new Date(STARTED_AT + index).toISOString(),
      origin: 'simulated',
      probeRevision: 'b'.repeat(40),
      toolDigest: TOOLS,
      collectorDigest: COLLECTOR,
      planDigest: planDigest ?? null,
      buildDigest,
      setup: Object.fromEntries(setupKeys.map((key) => [key, SETUP_VALUE])),
      evidence: evidence as Evidence,
    }));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Claims that a device was there. Only for showing what the other locks do. */
export function asDevice<Evidence>(rows: AttemptRow<Evidence>[]): AttemptRow<Evidence>[] {
  return rows.map((row) => ({ ...row, origin: 'device' }));
}

export function changeCase<Evidence>(rows: AttemptRow<Evidence>[], caseId: string, change: Partial<Evidence>) {
  return rows.map((row) => (row.caseId === caseId ? { ...row, evidence: { ...row.evidence, ...change } } : row));
}
