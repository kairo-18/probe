// One row per case and run, written once and never changed. verdict.ts decides over them.
import { readFile } from 'node:fs/promises';
import { SetupError } from '../setup-error.ts';
import type { Check } from './checks.ts';

export interface G1Row {
  gate: 'G1';
  run: number;
  caseId: string;
  attempt: number;
  recordedAt: string;
  probeRevision: string;
  /** SHA-256 over the files of this folder, because a commit does not identify uncommitted code. */
  runnerDigest: string;
  setup: Record<string, string>;
  buildDigest: string | null;
  expected: 'passed';
  observed: 'passed' | 'failed' | 'not-run';
  reason: string | null;
  checks: Check[];
  observations: Record<string, unknown>;
  timingsMs: Record<string, number>;
  /** Only in rows of studio-check.ts. */
  automatedRun?: { run: number; digest: string };
  studio?: StudioIdentity | null;
}

export interface StudioIdentity {
  version: string;
  build: string;
  platformTools: string;
  adbDigest: string;
  adbProtocol: string;
}

/** The line as it was written, because Studio evidence names a run by the digest of its lines. */
export interface RecordedRow {
  line: string;
  row: G1Row;
}

export type CaseOutcome = Pick<G1Row, 'caseId' | 'observed' | 'reason' | 'checks' | 'observations' | 'timingsMs'>;

export function outcomeOf(
  caseId: string,
  checks: Check[],
  details: { error: string | null; observations: Record<string, unknown>; totalMs: number },
): CaseOutcome {
  const failed = checks.filter(({ isPassed }) => !isPassed).map(({ name }) => name);
  const reason = details.error ?? failed[0] ?? (checks.length === 0 ? 'no-checks' : null);
  const { observations, totalMs } = details;
  return {
    caseId,
    observed: reason ? 'failed' : 'passed',
    reason,
    checks,
    observations,
    timingsMs: { total: totalMs },
  };
}

export function notRun(caseId: string, reason: string): CaseOutcome {
  return { caseId, observed: 'not-run', reason, checks: [], observations: {}, timingsMs: {} };
}

export async function readRows(file: string) {
  const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw new SetupError('The results file cannot be read');
  });
  return parseRows(text);
}

/** One broken line makes the whole file worthless: nobody knows what it said. */
export function parseRows(text: string): RecordedRow[] {
  if (text !== '' && !text.endsWith('\n')) throw new SetupError('The results file is cut off');
  const lines = text.split('\n').slice(0, -1);
  return lines.map((line, index) => {
    const row = parseJson(line);
    if (!isRow(row)) throw new SetupError(`Line ${index + 1} of the results file is not a row of G1`);
    return { line, row };
  });
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function isRow(value: unknown): value is G1Row {
  if (!isRecord(value)) return false;
  const { gate, run, caseId, attempt, recordedAt, setup, buildDigest, expected, observed, reason, checks } = value;
  return (
    gate === 'G1' &&
    expected === 'passed' &&
    [run, attempt].every((count) => Number.isSafeInteger(count) && Number(count) > 0) &&
    [caseId, recordedAt].every((text) => typeof text === 'string' && text !== '') &&
    !Number.isNaN(Date.parse(String(recordedAt))) &&
    /^[\da-f]{40}(-dirty)?$/.test(String(value.probeRevision)) &&
    isDigest(value.runnerDigest) &&
    (buildDigest === null || isDigest(buildDigest)) &&
    isRecordOfText(setup) &&
    ['passed', 'failed', 'not-run'].includes(String(observed)) &&
    (reason === null || typeof reason === 'string') &&
    Array.isArray(checks) &&
    checks.every(isCheck) &&
    (value.automatedRun === undefined || isBinding(value.automatedRun)) &&
    (value.studio === undefined || value.studio === null || isRecordOfText(value.studio))
  );
}

function isCheck(value: unknown) {
  if (!isRecord(value) || typeof value.name !== 'string' || typeof value.isPassed !== 'boolean') return false;
  return value.source === undefined || value.source === 'person';
}

function isBinding(value: unknown) {
  return isRecord(value) && Number.isSafeInteger(value.run) && isDigest(value.digest);
}

function isDigest(value: unknown) {
  return typeof value === 'string' && /^[\da-f]{64}$/.test(value);
}

function isRecordOfText(value: unknown) {
  return isRecord(value) && Object.values(value).every((text) => typeof text === 'string' && text !== '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Our own messages name no path. Anything else is reduced to a code. */
export function describeError(error: unknown) {
  if (!(error instanceof Error)) return 'case-error';
  const isOurs = /^(Gave up waiting for|the (probe|neighbour) (server|emulator) ended|The |Appium )[\w '.]*$/.test(
    error.message,
  );
  return isOurs ? error.message : `case-error: ${(error as NodeJS.ErrnoException).code ?? error.name}`;
}
