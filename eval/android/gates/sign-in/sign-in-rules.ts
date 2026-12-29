// G5: can a private sign-in be reused, only as the right user, and does it go away for good? People, passwords and
// tokens are made up. An identity appears here only as a keyed digest.
import type { AttemptRow } from '../attempt-row.ts';
import { type GateRules, type PlannedCase, failIf, nameOf } from '../gate.ts';
import { isScan, judgeContent, judgeScan } from '../recording/scan-folder.ts';
import { type TypeOf, eitherOf, isCount, isDigest, listOf, oneOf, orNull, shape } from '../shape.ts';
import {
  CONCURRENT_STARTS,
  SEQUENTIAL_STARTS,
  hasStateOfTwoUsers,
  isExpired,
  isProvenInARow,
  isStart,
  isWrongUser,
  startsOf,
  whyNotAtOnce,
  whyNotInARow,
  whyNotReused,
  whyNotUpgraded,
} from './start-reuse.ts';

/** In this order, so that nothing can start a user whose data is half gone. */
export const DELETION_STEPS = ['refuse-new-use', 'stop-jobs', 'unmount', 'delete-passphrase', 'delete-image'] as const;
export const CRASH_POINTS = DELETION_STEPS.slice(0, -1);
/** Recorded apart. They decide what may be offered, not whether the gate passes. */
export const OPTIONAL_CASES: PlannedCase[] = [
  { id: 'password-concurrent', attempts: CONCURRENT_STARTS },
  ...['sso', 'one-time-code', 'upgraded-build', 'rotating-tokens', 'full-snapshot'].map((id) => ({
    id,
    attempts: SEQUENTIAL_STARTS,
  })),
];

const isIsolation = shape({
  kind: oneOf('isolation'),
  ownIdentity: isDigest,
  otherIdentity: isDigest,
  shownIdentities: listOf(isDigest, 100),
  /** Searched for what was planted for the other user. */
  evidence: isScan,
  storage: isScan,
  /** The same search where the other user's secrets belong. It has to find the bars in a picture and the text. */
  planted: shape({ evidence: isScan, storage: isScan }),
});
const OBSERVERS = {
  driverSessions: isCount,
  treeReadings: isCount,
  pictures: isCount,
  packetCaptures: isCount,
  logReadings: isCount,
  clipboardSyncs: isCount,
  modelCalls: isCount,
};
const isPrivatePhase = shape({
  kind: oneOf('private-phase'),
  secretsTyped: isCount,
  observers: shape(OBSERVERS),
  /** Everything Probe, driver and emulator wrote, searched for what was typed. */
  leftovers: isScan,
});
const isDeletion = shape({
  kind: oneOf('deletion'),
  crashedAfter: orNull(oneOf(...DELETION_STEPS)),
  startsAfterCrash: isCount,
  jobsBefore: isCount,
  /** As they ended. After a crash the next start goes on, and may do again what was done before. */
  steps: listOf(oneOf(...DELETION_STEPS), 50),
  usesAsked: isCount,
  usesGranted: isCount,
  left: shape({ jobs: isCount, mounts: isCount, passphrases: isCount, images: isCount }),
  leftovers: isScan,
});
const isEvidence = eitherOf(eitherOf(isStart, isIsolation), eitherOf(isPrivatePhase, isDeletion));
export type SignInEvidence = TypeOf<typeof isEvidence>;
type Row = AttemptRow<SignInEvidence>;

const REQUIRED_CASES: PlannedCase[] = [
  { id: 'password-sequential', attempts: SEQUENTIAL_STARTS },
  { id: 'isolation-first-user', attempts: 1 },
  { id: 'isolation-second-user', attempts: 1 },
  { id: 'private-phase', attempts: 2 },
  { id: 'deletion', attempts: 1 },
  ...CRASH_POINTS.map((step) => ({ id: `deletion-crash-after-${step}`, attempts: 1 })),
];

export const SIGN_IN_RULES: GateRules<SignInEvidence> = {
  gate: 'G5',
  setupKeys: ['os', 'host', 'node', 'emulator', 'image', 'platformTools', 'appium', 'uiautomator2', 'savedAs'],
  isEvidence,
  planCases: (rows) => [
    ...REQUIRED_CASES,
    ...OPTIONAL_CASES.filter(({ id }) => rows.some(({ caseId }) => caseId === id)),
  ],
  score,
  notes: ['a pass covers password sign-in, one start after the other, and the methods listed as proven'],
};

function score(rows: Row[], isComplete: boolean) {
  const starts = rows.flatMap(({ evidence }) => (evidence.kind === 'start' ? [evidence] : []));
  const sequential = startsOf(rows, 'password-sequential');
  const failures = [
    ...rows.flatMap((row) => judge(row).map((reason) => `${nameOf(row)}: ${reason}`)),
    ...failIf(hasStateOfTwoUsers(starts), 'one saved state signed in two different users'),
    ...sequential.flatMap(({ row, start }) => whyNotReused(start).map((reason) => `${nameOf(row)}: ${reason}`)),
    ...(isComplete ? [...whyNotInARow(sequential), ...findIsolationGaps(rows), ...findOtherBuilds(rows)] : []),
  ];
  return {
    failures,
    problems: rows.flatMap((row) =>
      failIf(row.evidence.kind !== kindOf(row.caseId), `${nameOf(row)}: evidence of another case`),
    ),
    measures: {
      passwordStarts: `${sequential.filter(({ start }) => whyNotReused(start).length === 0).length}/${sequential.length}`,
      startsAfterExpiry: sequential.filter(({ start }) => isExpired(start)).length,
      ...describeReuse(rows, isComplete),
      wrongIdentities: starts.filter(isWrongUser).length,
      secretsFound: rows.reduce((total, { evidence }) => total + countSecrets(evidence), 0),
    },
  };
}

/** Nothing is called proven while the run is incomplete or its rows do not belong together. */
function describeReuse(rows: Row[], isComplete: boolean) {
  const sequential = startsOf(rows, 'password-sequential');
  const concurrent = startsOf(rows, 'password-concurrent');
  const whyNotConcurrent = [...failIf(!isComplete, 'the run is not complete'), ...whyNotAtOnce(sequential, concurrent)];
  const upgraded = startsOf(rows, 'upgraded-build');
  const whyNotUpgradedBuild = [
    ...failIf(!isComplete, 'the run is not complete'),
    ...whyNotUpgraded(sequential, upgraded),
  ];
  const isConcurrentProven = whyNotConcurrent.length === 0;
  const isSequentialProven = isComplete && isProvenInARow(sequential);
  const isProven = (id: string, attempts: typeof sequential) => {
    if (id === 'password-concurrent') return isConcurrentProven;
    if (id === 'upgraded-build') return whyNotUpgradedBuild.length === 0;
    return isComplete && isProvenInARow(attempts);
  };
  const describeMethod = ({ id }: PlannedCase) => {
    const attempts = startsOf(rows, id);
    if (attempts.length === 0) return 'not measured';
    return isProven(id, attempts) ? 'proven' : 'not proven';
  };
  return {
    reuseLevel: isConcurrentProven ? 'concurrent' : isSequentialProven ? 'sequential' : 'none',
    /** Not failures: the gate can pass with sequential reuse alone. */
    whyNotConcurrent: concurrent.length === 0 ? [] : whyNotConcurrent,
    whyNotUpgraded: upgraded.length === 0 ? [] : whyNotUpgradedBuild,
    methods: Object.fromEntries(OPTIONAL_CASES.map((item) => [item.id, describeMethod(item)])),
  };
}

function kindOf(caseId: string): SignInEvidence['kind'] {
  if (caseId.startsWith('isolation-')) return 'isolation';
  if (caseId.startsWith('deletion')) return 'deletion';
  return caseId === 'private-phase' ? 'private-phase' : 'start';
}

/** What is wrong with any row, also of a method that is only recorded. */
function judge(row: Row): string[] {
  const { caseId, evidence, buildDigest } = row;
  const isRequired = REQUIRED_CASES.some(({ id }) => id === caseId);
  return [...failIf(isRequired && buildDigest === null, 'unknown: names no build'), ...judgeEvidence(evidence, caseId)];
}

function judgeEvidence(evidence: SignInEvidence, caseId: string): string[] {
  switch (evidence.kind) {
    case 'start':
      return failIf(isWrongUser(evidence), 'another user was signed in');
    case 'isolation':
      return judgeIsolation(evidence);
    case 'private-phase':
      return [
        ...failIf(evidence.secretsTyped === 0, 'unknown: nothing was typed'),
        ...Object.entries(evidence.observers).flatMap(([name, count]) =>
          failIf(count > 0, `${name} during the sign-in`),
        ),
        ...judgeScan(evidence.leftovers, 'what the sign-in left'),
        ...judgeContent(evidence.leftovers, 'what the sign-in left'),
      ];
    case 'deletion':
      return judgeDeletion(evidence, caseId);
  }
}

function judgeIsolation({
  ownIdentity,
  otherIdentity,
  shownIdentities,
  evidence,
  storage,
  planted,
}: TypeOf<typeof isIsolation>) {
  return [
    ...failIf(ownIdentity === otherIdentity, 'unknown: both users are the same'),
    ...failIf(shownIdentities.length === 0, 'unknown: no identity was seen'),
    ...failIf(
      shownIdentities.some((identity) => identity !== ownIdentity),
      'another identity was shown',
    ),
    ...judgeScan(evidence, 'the evidence of this user', { needsBars: true }),
    ...judgeContent(evidence, 'the evidence of this user'),
    ...failIf(evidence.pictures <= evidence.barControls, 'unknown: the evidence of this user has no picture'),
    ...judgeScan(storage, 'the storage of this user'),
    ...judgeContent(storage, 'the storage of this user'),
    ...failIf(planted.evidence.barHits === 0, 'unknown: no bars were planted in the evidence of the other user'),
    ...failIf(planted.storage.textHits === 0, 'unknown: no text was planted in the storage of the other user'),
  ];
}

function judgeDeletion(evidence: TypeOf<typeof isDeletion>, caseId: string) {
  const { crashedAfter, startsAfterCrash, jobsBefore, steps, usesAsked, usesGranted, left, leftovers } = evidence;
  const planned = CRASH_POINTS.find((step) => caseId === `deletion-crash-after-${step}`) ?? null;
  return [
    ...failIf(crashedAfter !== planned, 'unknown: crashed at another point'),
    ...failIf(planned !== null && startsAfterCrash !== 1, 'the next start did not finish it'),
    ...failIf(planned === null && startsAfterCrash !== 0, 'unknown: started again without a crash'),
    ...failIf(!isWholeDeletion(steps, planned), 'steps are missing or in another order'),
    ...failIf(jobsBefore === 0 || usesAsked === 0, 'unknown: the user was not in use or not asked for again'),
    ...failIf(usesGranted > 0, 'a deleted user could be used'),
    ...Object.entries(left).flatMap(([name, count]) => failIf(count > 0, `${name} are left`)),
    ...judgeScan(leftovers, 'what the deletion left'),
  ];
}

/** All steps once and in order. After a crash: those up to it, then in order to the end, from the next step or before. */
function isWholeDeletion(steps: string[], crashedAfter: (typeof DELETION_STEPS)[number] | null) {
  if (crashedAfter === null) return steps.join() === DELETION_STEPS.join();
  const done = DELETION_STEPS.slice(0, DELETION_STEPS.indexOf(crashedAfter) + 1);
  return [...done.keys(), done.length].some((from) => steps.join() === [...done, ...DELETION_STEPS.slice(from)].join());
}

function findIsolationGaps(rows: Row[]) {
  const [first, second] = ['isolation-first-user', 'isolation-second-user'].map((id) => {
    const evidence = rows.find(({ caseId }) => caseId === id)?.evidence;
    return evidence?.kind === 'isolation' ? evidence : null;
  });
  if (!first || !second) return ['the two users were not checked against each other'];
  const isCrossed = first.ownIdentity === second.otherIdentity && first.otherIdentity === second.ownIdentity;
  const reused = startsOf(rows, 'password-sequential').map(({ start }) => start.wantedIdentity);
  return [
    ...failIf(!isCrossed, 'the two users were not checked against each other'),
    ...failIf(
      !reused.some((identity) => identity === first.ownIdentity || identity === second.ownIdentity),
      'neither of the two users is the one of the sequential starts',
    ),
  ];
}

/** Reuse, isolation, silence and deletion are one claim about one app. */
function findOtherBuilds(rows: Row[]) {
  const build = startsOf(rows, 'password-sequential')[0]?.row.buildDigest;
  return rows
    .filter(({ caseId }) => caseId !== 'password-sequential' && REQUIRED_CASES.some(({ id }) => id === caseId))
    .flatMap((row) => failIf(row.buildDigest !== build, `${nameOf(row)}: another build than the sequential starts`));
}

function countSecrets(evidence: SignInEvidence) {
  if (evidence.kind === 'start') return 0;
  const scans = evidence.kind === 'isolation' ? [evidence.evidence, evidence.storage] : [evidence.leftovers];
  return scans.reduce((total, { textHits, barHits }) => total + textHits + barHits, 0);
}
