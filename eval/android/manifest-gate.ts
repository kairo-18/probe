// Gate G0: is there a complete observation of the final APK for each of the seven builds?
// It answers only that. Whether a build suits Probe is a separate judgement, helped by `reviewFlags`.
import { COHORT, type CohortCase, type Deviation, type Role } from './cohort.ts';
import type { ApkFacts, Failure, Inspection } from './inspect-apk.ts';

export type Reason =
  | Failure
  | 'artifact-missing'
  | 'published-digest-differs'
  | 'other-application'
  | 'other-framework'
  | 'other-variant'
  | 'same-artifact-as-another-case';

export type ReviewFlag =
  | 'declares-internet'
  | 'not-debuggable'
  | 'test-only'
  | 'split'
  | 'no-launcher'
  | 'several-launchers'
  | 'launcher-is-alias'
  | 'launcher-disabled'
  | 'launcher-not-exported'
  | 'code-not-bundled'
  | 'something-unknown';

/** One line of results.jsonl. */
export interface GateRow {
  gate: 'G0';
  /** Numbers the runs in one file. Rows of the first recorded run are older than this field and lack it. */
  run?: number;
  caseId: string;
  role: Role;
  setupId: string;
  /** What the case names, down to `buildCommand`. It describes the file only when `deviations` is empty. */
  source: string;
  appRevision: string;
  variant: string;
  buildCommand: string;
  deviations: Deviation[];
  /** `-dirty` at the end means uncommitted changes, so the commit alone does not identify the runner. */
  probeRevision: string;
  recordedAt: string;
  attempt: number;
  buildDigest: string | null;
  expected: 'inspected';
  observed: 'inspected' | 'incomplete';
  reason: Reason | null;
  timingsMs: { inspect: number };
  reviewFlags: ReviewFlag[];
  facts: ApkFacts | null;
}

export interface GateResult {
  /** `complete-with-deviations`: all seven observed, but some are not, or not provably, the build the plan names. */
  status: 'complete' | 'complete-with-deviations' | 'incomplete';
  inspected: string[];
  incomplete: string[];
}

/** Why an inspection does not count for this case, or null. */
export function rejectionReason(candidate: CohortCase, { digest, facts, failure }: Inspection): Reason | null {
  if (candidate.publishedDigest && digest && digest !== candidate.publishedDigest) return 'published-digest-differs';
  if (failure) return failure;
  if (!facts) return 'artifact-missing';
  if (facts.applicationId !== candidate.applicationId) return 'other-application';
  if (facts.framework !== candidate.framework) return 'other-framework';
  if (facts.isDebuggable !== candidate.isDebuggable) return 'other-variant';
  return null;
}

/** One file cannot stand for two cases, so neither keeps it. A case that already failed keeps its own reason. */
export function rejectSharedArtifacts(rows: GateRow[]): GateRow[] {
  return rows.map((row) => {
    const isShared = rows.some((other) => other !== row && row.buildDigest && other.buildDigest === row.buildDigest);
    return isShared ? { ...row, observed: 'incomplete', reason: row.reason ?? 'same-artifact-as-another-case' } : row;
  });
}

export function rowsOfRun(rows: GateRow[], run: number) {
  return rows.filter((row) => runOf(row) === run);
}

export function nextRun(rows: GateRow[]) {
  return Math.max(0, ...rows.map(runOf)) + 1;
}

function runOf(row: GateRow) {
  return row.run ?? 1;
}

/** Judges the rows of one run by what they record, not by what the cohort says today. */
export function decideGate(rows: GateRow[]): GateResult {
  const checked = rejectSharedArtifacts(rows);
  const required = COHORT.filter(({ role }) => role === 'required').map(({ id }) => ({
    id,
    row: onlyInspectedRow(checked, id),
  }));
  const incomplete = required.filter(({ row }) => !row);
  const hasDeviation = required.some(({ row }) => row && row.deviations.length > 0);
  const completeStatus = hasDeviation ? 'complete-with-deviations' : 'complete';
  return {
    status: incomplete.length > 0 ? 'incomplete' : completeStatus,
    inspected: required.filter(({ row }) => row).map(({ id }) => id),
    incomplete: incomplete.map(({ id }) => id),
  };
}

/** Two rows for one case are ambiguous, so neither counts. */
function onlyInspectedRow(rows: GateRow[], id: string) {
  const [row, ...others] = rows.filter(({ caseId }) => caseId === id);
  if (!row || others.length > 0 || row.role !== 'required') return undefined;
  const isInspected = row.observed === 'inspected' && row.reason === null && row.buildDigest && row.facts;
  return isInspected ? row : undefined;
}

export function exitCodeFor({ status }: GateResult) {
  return status === 'complete' ? 0 : 1;
}

export function reviewFlags(facts: ApkFacts): ReviewFlag[] {
  const { launchers, permissions, isDebuggable, isTestOnly, isSplit, bundledCode } = facts;
  const checks: [ReviewFlag, boolean][] = [
    ['declares-internet', permissions.some(({ name }) => name === 'android.permission.INTERNET')],
    ['not-debuggable', isDebuggable === false],
    ['test-only', isTestOnly === true],
    ['split', isSplit === true],
    ['no-launcher', launchers.length === 0],
    ['several-launchers', launchers.filter(({ isEnabled }) => isEnabled !== false).length > 1],
    ['launcher-is-alias', launchers.some(({ aliasOf }) => aliasOf !== null)],
    ['launcher-disabled', launchers.some(({ isEnabled }) => isEnabled === false)],
    ['launcher-not-exported', launchers.some(({ isExported }) => isExported === false)],
    ['code-not-bundled', bundledCode === 'not-found'],
    [
      'something-unknown',
      [
        isDebuggable,
        isTestOnly,
        isSplit,
        ...launchers.flatMap(({ isEnabled, isExported }) => [isEnabled, isExported]),
      ].includes('unknown'),
    ],
  ];
  return checks.filter(([, applies]) => applies).map(([name]) => name);
}
