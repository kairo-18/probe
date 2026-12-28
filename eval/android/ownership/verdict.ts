// The verdict over recorded rows. It takes one automated run as a whole and adds only the Studio checks that name
// exactly that run. Nothing is repaired, picked or carried over from another run.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CLEANUP_CASE, PENDING, RUNNABLE, UNPROVEN } from './cases.ts';
import type { G1Row, RecordedRow } from './evidence.ts';
import { requiredChecks } from './required-checks.ts';

const AUTOMATED_CASES = [...RUNNABLE.map(({ id }) => id), CLEANUP_CASE];
const STUDIO_CASES = PENDING.map(({ id }) => id);
const UNPROVEN_CASES = UNPROVEN.map(({ id }) => id);
export const REQUIRED = [...AUTOMATED_CASES, ...STUDIO_CASES];
/** All but the stand-in's platform tools. Every build of the app has a digest of its own, so its source is compared. */
const SHARED_SETUP = [
  'os',
  'host',
  'node',
  'emulator',
  'image',
  'platformTools',
  'fixtureSource',
  'appium',
  'uiautomator2',
];

export interface Evidence {
  automated: RecordedRow[];
  studio: RecordedRow[];
  /** Of the runner as it is now. Rows of an earlier one say nothing about it. */
  runnerDigest: string;
  /** The latest one when left out. */
  run?: number;
}

export function decideG1({ automated, studio, runnerDigest, run = latestRun(automated) }: Evidence) {
  const ofRun = rowsOfRun(automated, run);
  const studioOfRun = rowsOfRun(studio, run);
  const problems = [
    ...findAttemptProblems(automated),
    ...findAttemptProblems(studio),
    ...findRunProblems(ofRun),
    ...studio.flatMap(({ row }) => findBindingProblems(row, automated)),
    ...findStudioProblems(studioOfRun),
    ...[...ofRun, ...studioOfRun].flatMap((row) => findCheckProblems(row, runnerDigest)),
  ];
  const observed = [...ofRun, ...studioOfRun];
  const failed = REQUIRED.filter((id) => observed.some((row) => row.caseId === id && hasFailed(row)));
  // An earlier runner made other checks. What it showed stays on record, but is no result of this one.
  const isCurrent = observed.every((row) => row.runnerDigest === runnerDigest);
  const passed = REQUIRED.filter((id) => {
    if (!isCurrent) return false;
    const rows = observed.filter((row) => row.caseId === id && row.observed !== 'not-run');
    return (
      rows.length === 1 &&
      !failed.includes(id) &&
      rows.flatMap((row) => findCheckProblems(row, runnerDigest)).length === 0
    );
  });
  const pending = REQUIRED.filter((id) => !passed.includes(id) && !failed.includes(id));
  const blockers = findBlockers(ofRun, run < latestRun(automated), runnerDigest);
  const isOpen = pending.length > 0 || blockers.length > 0;
  const verdict = failed.length > 0 ? 'failed' : problems.length > 0 ? 'invalid' : isOpen ? 'pending' : 'passed';
  return {
    gate: 'G1',
    scope: 'emulators-only',
    verdict,
    run,
    runnerDigest: ofRun[0]?.runnerDigest ?? null,
    passed,
    failed,
    pending,
    unproven: UNPROVEN_CASES,
    problems: [...new Set(problems)],
    blockers,
    confirmedByPerson: listPersonClaims(studioOfRun),
    studio: studioOfRun[0]?.studio ?? null,
    recorded: listRecorded([...automated, ...studio]),
  };
}

export function latestRun(rows: RecordedRow[]) {
  return Math.max(0, ...rows.map(({ row }) => row.run));
}

/** Names a run by its lines, so a Studio check cannot move to a run that was edited or that only has its number. */
export function digestRun(rows: RecordedRow[], run: number) {
  const lines = rows.filter(({ row }) => row.run === run).map(({ line }) => line + '\n');
  return createHash('sha256').update(lines.join('')).digest('hex');
}

function rowsOfRun(rows: RecordedRow[], run: number) {
  return rows.map(({ row }) => row).filter((row) => row.run === run);
}

/** A gap means that an earlier attempt was taken out of the file. */
function findAttemptProblems(rows: RecordedRow[]) {
  return rows.flatMap(({ row }, index) => {
    const earlier = rows.slice(0, index).filter((candidate) => candidate.row.caseId === row.caseId);
    return row.attempt === earlier.length + 1 ? [] : [`${row.caseId}: an attempt is missing or repeated`];
  });
}

function findRunProblems(rows: G1Row[]) {
  const [first] = rows;
  if (!first) return ['the run has no rows'];
  const known = [...REQUIRED, ...UNPROVEN_CASES];
  return [
    ...known.flatMap((id) => {
      const count = rows.filter(({ caseId }) => caseId === id).length;
      return count === 1 ? [] : [`${id}: ${count} rows in the run, needs exactly 1`];
    }),
    ...rows.flatMap((row) => (known.includes(row.caseId) ? [] : [`${row.caseId}: unknown case`])),
    ...rows.flatMap((row) => (hasSameIdentity(row, first) ? [] : [`${row.caseId}: measured with another setup`])),
    ...rows.flatMap((row) =>
      AUTOMATED_CASES.includes(row.caseId) || row.observed === 'not-run'
        ? []
        : [`${row.caseId}: the automated run cannot measure this`],
    ),
    ...rows.flatMap((row) => (row.automatedRun || row.studio ? [`${row.caseId}: a Studio row in the run`] : [])),
  ];
}

function hasSameIdentity(row: G1Row, other: G1Row) {
  const identityOf = ({ setup, buildDigest, probeRevision, runnerDigest }: G1Row) =>
    [setup, buildDigest, probeRevision, runnerDigest] as const;
  return isDeepStrictEqual(identityOf(row), identityOf(other));
}

/** Also for Studio rows of earlier runs: evidence that belongs to nothing in the file is not history, but a mix-up. */
function findBindingProblems(row: G1Row, automated: RecordedRow[]) {
  const [first] = rowsOfRun(automated, row.run);
  const isBound = row.automatedRun?.run === row.run && row.automatedRun.digest === digestRun(automated, row.run);
  if (!first || !isBound) return [`${row.caseId}: belongs to no recorded run`];
  const isSameSetup = SHARED_SETUP.every((key) => row.setup[key] !== undefined && row.setup[key] === first.setup[key]);
  const isSameCode = row.runnerDigest === first.runnerDigest && row.probeRevision === first.probeRevision;
  return [
    ...(isSameSetup && isSameCode ? [] : [`${row.caseId}: measured with another setup than its run`]),
    ...(Date.parse(row.recordedAt) > Date.parse(first.recordedAt) ? [] : [`${row.caseId}: older than its run`]),
  ];
}

function findStudioProblems(rows: G1Row[]) {
  const studios = rows.filter((row) => row.observed === 'passed').map(({ studio }) => studio);
  const isComplete = studios.every((studio) =>
    ['version', 'build', 'platformTools', 'adbDigest', 'adbProtocol'].every((key) => key in (studio ?? {})),
  );
  return [
    ...rows.flatMap(({ caseId, observed }) =>
      STUDIO_CASES.includes(caseId) && observed !== 'not-run' ? [] : [`${caseId}: not a result of a Studio check`],
    ),
    // A second try needs a new run. Otherwise the better of two results could be picked.
    ...STUDIO_CASES.flatMap((id) =>
      rows.filter(({ caseId }) => caseId === id).length > 1 ? [`${id}: more than one result for the run`] : [],
    ),
    ...(isComplete ? [] : ['the version of Studio is missing']),
    ...(studios.every((studio) => isDeepStrictEqual(studio, studios[0])) ? [] : ['the orders used different Studios']),
    ...(rows.some(({ studio, setup }) => studio?.platformTools === setup.platformTools)
      ? ['Studio used the platform tools of Probe']
      : []),
  ];
}

function findCheckProblems(row: G1Row, currentRunner: string): string[] {
  const { caseId, observed, reason, buildDigest, checks } = row;
  if (observed === 'failed') return [];
  if (observed === 'not-run') return checks.length === 0 && reason ? [] : [`${caseId}: not run, but with results`];
  const expected = requiredChecks(caseId);
  const namesFrom = (source?: 'person') =>
    checks
      .filter((check) => check.source === source)
      .map(({ name }) => name)
      .sort();
  const isExpected =
    isDeepStrictEqual(namesFrom(), [...expected.measured].sort()) &&
    isDeepStrictEqual(namesFrom('person'), [...expected.person].sort());
  const isDistinct = new Set(checks.map(({ name }) => name)).size === checks.length;
  const isComplete = checks.length > 0 && isDistinct && (isExpected || row.runnerDigest !== currentRunner);
  return [
    ...(isComplete ? [] : [`${caseId}: checks are missing, repeated or unknown`]),
    ...(reason === null ? [] : [`${caseId}: passed, but with a reason against it`]),
    ...(buildDigest === null ? [`${caseId}: names no build`] : []),
  ];
}

function hasFailed({ observed, checks }: G1Row) {
  return observed === 'failed' || checks.some(({ isPassed }) => !isPassed);
}

function findBlockers(rows: G1Row[], isSuperseded: boolean, runnerDigest: string) {
  return [
    ...(rows.some((row) => row.runnerDigest !== runnerDigest) ? ['the runner has changed since this run'] : []),
    ...(isSuperseded ? ['a later run exists'] : []),
  ];
}

function listPersonClaims(rows: G1Row[]) {
  return rows.flatMap(({ caseId, checks }) =>
    checks.filter(({ source }) => source === 'person').map(({ name }) => `${caseId}: ${name}`),
  );
}

/** Not part of the verdict, but shown with it: a run that failed before must stay visible. */
function listRecorded(rows: RecordedRow[]) {
  return rows
    .map(({ row }) => row)
    .filter((row) => row.observed !== 'not-run')
    .map((row) => ({ run: row.run, caseId: row.caseId, attempt: row.attempt, observed: row.observed }));
}
