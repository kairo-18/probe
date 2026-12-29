import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttemptRow } from '../gates/attempt-row.ts';
import { decideGate } from '../gates/decide.ts';
import { DELETION_STEPS, SIGN_IN_RULES, type SignInEvidence } from '../gates/sign-in/sign-in-rules.ts';
import { SIGN_IN_SIMULATION } from '../gates/sign-in/sign-in-simulation.ts';
import type { Start } from '../gates/sign-in/start-reuse.ts';
import { APPROVED, asDevice, changeCase, makeRows } from './gates-samples.ts';

type Rows = AttemptRow<SignInEvidence>[];
const complete = asDevice(await makeRows<SignInEvidence>(SIGN_IN_RULES));
const decide = (rows: Rows) => decideGate(SIGN_IN_RULES, rows, APPROVED);
const changeStart = (caseId: string, attempt: number, change: (start: Start) => Partial<Start>) =>
  complete.map((row) =>
    row.caseId === caseId && row.attempt === attempt && row.evidence.kind === 'start'
      ? { ...row, evidence: { ...row.evidence, ...change(row.evidence) } }
      : row,
  );
/** The same start at another time. The token was issued when it was. */
const shiftBy = (offsetMs: number) => (start: Start) => ({
  startedAtMs: start.startedAtMs + offsetMs,
  checkedAtMs: start.checkedAtMs + offsetMs,
  stoppedAtMs: start.stoppedAtMs + offsetMs,
  accessTokenAgeMs: start.accessTokenAgeMs + offsetMs,
});
const OTHER = 'f'.repeat(64);
/** A steps file, a frame and both controls. */
const CLEAN = {
  files: 4,
  emptyFiles: 0,
  bytes: 9,
  pictures: 2,
  unreadable: 0,
  textHits: 0,
  barHits: 0,
  textControls: 1,
  barControls: 1,
};
/** Nothing but the controls. */
const UNUSED = { ...CLEAN, files: 2, pictures: 1 };
const PLANTED = { evidence: { ...CLEAN, barHits: 1 }, storage: { ...CLEAN, textHits: 1 } };

test('proves sequential reuse, and concurrent reuse only on top of it', () => {
  assert.equal(decide(complete).measures.reuseLevel, 'concurrent');
  const sequential = decide(complete.filter(({ caseId }) => caseId !== 'password-concurrent'));
  assert.deepEqual([sequential.verdict, sequential.measures.reuseLevel], ['passed', 'sequential']);
  const beforeExpiry = decide(changeCase(complete, 'password-concurrent', { accessTokenAgeMs: 0 }));
  assert.deepEqual([beforeExpiry.verdict, beforeExpiry.measures.reuseLevel], ['passed', 'sequential']);
});

const NOT_CONCURRENT: [string, Rows, RegExp][] = [
  [
    'another user and state',
    changeStart('password-concurrent', 2, () => ({
      savedStateDigest: OTHER,
      wantedIdentity: OTHER,
      shownIdentity: OTHER,
    })),
    /different saved states.*different users/,
  ],
  [
    'all three from another user',
    changeCase(complete, 'password-concurrent', {
      savedStateDigest: OTHER,
      wantedIdentity: OTHER,
      shownIdentity: OTHER,
    }),
    /different saved states.*different users/,
  ],
  ['another state', changeStart('password-concurrent', 3, () => ({ savedStateDigest: OTHER })), /different saved/],
  [
    'another build',
    complete.map((row) => (row.caseId === 'password-concurrent' ? { ...row, buildDigest: OTHER } : row)),
    /different builds/,
  ],
  ['second copy after the first', changeStart('password-concurrent', 2, shiftBy(250)), /at once/],
  ['pair started before the fifth stop', changeStart('password-concurrent', 1, shiftBy(-150)), /sequential starts/],
  ['second copy during the fifth start', changeStart('password-concurrent', 2, shiftBy(-250)), /sequential starts/],
  [
    'first copy stopped before the second was checked',
    changeStart('password-concurrent', 1, ({ checkedAtMs }) => ({ stoppedAtMs: checkedAtMs + 1 })),
    /at once/,
  ],
  ['third start during the pair', changeStart('password-concurrent', 3, shiftBy(-150)), /come after both/],
  ['third start as the pair stops', changeStart('password-concurrent', 3, shiftBy(-100)), /come after both/],
  ['one copy before expiry', changeStart('password-concurrent', 1, () => ({ accessTokenAgeMs: 0 })), /both start/],
  [
    'exactly at expiry',
    changeStart('password-concurrent', 1, (start) => ({ accessTokenAgeMs: start.accessTokenLifetimeMs })),
    /both start/,
  ],
  ['a token without a lifetime', changeCase(complete, 'password-concurrent', { accessTokenLifetimeMs: 0 }), /both/],
  [
    'an age that does not fit the time',
    changeStart('password-concurrent', 1, (start) => ({ accessTokenAgeMs: start.accessTokenAgeMs + 1 })),
    /do not fit/,
  ],
  ['checked after it stopped', changeStart('password-concurrent', 3, () => ({ checkedAtMs: 1e9 })), /not checked/],
  [
    'third start signed out',
    changeStart('password-concurrent', 3, () => ({ shownIdentity: null, showsSignedOut: true })),
    /signed out/,
  ],
  ['no fresh answer', changeStart('password-concurrent', 2, () => ({ freshResponses: 0 })), /fresh answer/],
];

test('two copies prove concurrent reuse only for the state and user of the sequential starts', () => {
  for (const [name, rows, reason] of NOT_CONCURRENT) {
    const { verdict, measures } = decide(rows);
    const methods = measures.methods as Record<string, string>;
    const outcome = [verdict, measures.reuseLevel, methods['password-concurrent']];
    assert.deepEqual(outcome, ['passed', 'sequential', 'not proven'], name);
    assert.match((measures.whyNotConcurrent as string[]).join(), reason, name);
  }
});

test('one saved state that signs in two users fails the gate, also when the row asks for the second one', () => {
  const swapped = changeStart('password-concurrent', 2, () => ({ wantedIdentity: OTHER, shownIdentity: OTHER }));
  assert.equal(decide(swapped).verdict, 'failed');
  assert.match(decide(swapped).failures.join(), /two different users/);
  assert.equal(decide(swapped).measures.reuseLevel, 'sequential');
});

test('names no reuse level when a check of the sequential starts failed', () => {
  const cases: [Rows, RegExp][] = [
    [complete.map((row) => ({ ...row, buildDigest: null })), /missing build/],
    [changeStart('password-sequential', 2, () => ({ savedStateDigest: OTHER })), /different saved states/],
    [changeStart('password-sequential', 2, () => ({ wantedIdentity: OTHER, shownIdentity: OTHER })), /different users/],
    [changeCase(complete, 'password-sequential', { accessTokenAgeMs: 0 }), /fewer than 2 starts/],
    [changeCase(complete, 'password-sequential', { accessTokenLifetimeMs: 0 }), /fewer than 2 starts/],
    [changeStart('password-sequential', 2, shiftBy(-24_300)), /one after the other/],
    [changeStart('password-sequential', 4, shiftBy(50_000)), /one after the other/],
    [changeStart('password-sequential', 5, () => ({ showsSignedOut: true })), /signed out/],
  ];
  for (const [rows, reason] of cases) {
    const { verdict, failures, measures } = decide(rows);
    const methods = measures.methods as Record<string, string>;
    const outcome = [verdict, measures.reuseLevel, methods['password-concurrent']];
    assert.deepEqual(outcome, ['failed', 'none', 'not proven'], String(reason));
    assert.match(failures.join(), reason);
  }
  const open = decide(complete.filter(({ caseId }) => caseId !== 'deletion'));
  assert.deepEqual([open.verdict, open.measures.reuseLevel], ['pending', 'none']);
});

test('a method that is only recorded cannot fail the gate, but another user in it does', () => {
  const sso = (change: Partial<Start>) =>
    complete
      .filter(({ caseId }) => caseId === 'password-sequential')
      .map((row) => ({
        ...row,
        caseId: 'sso',
        recordedAt: '2027-01-02T01:00:00.000Z',
        evidence: { ...row.evidence, ...change } as SignInEvidence,
      }));
  const methodsOf = (rows: Rows) => decide(rows).measures.methods as Record<string, string>;
  assert.equal(methodsOf([...complete, ...sso({})]).sso, 'proven');
  for (const change of [{ shownIdentity: null, showsSignedOut: true }, { accessTokenAgeMs: 0 }, { startedAtMs: 0 }]) {
    const rows = [...complete, ...sso(change)];
    assert.deepEqual([decide(rows).verdict, methodsOf(rows).sso], ['passed', 'not proven']);
    assert.equal(decide(rows).measures.reuseLevel, 'concurrent');
  }
  assert.equal(decide([...complete, ...sso({ shownIdentity: OTHER })]).verdict, 'failed');
});

test('needs the right user, a fresh answer, expiry, isolation, silence and a whole deletion', () => {
  const wrong: [string, Partial<SignInEvidence>, RegExp][] = [
    ['password-sequential', { shownIdentity: null }, /not confirmed/],
    ['password-sequential', { showsSignedOut: true }, /signed out/],
    ['password-sequential', { shownIdentity: OTHER }, /another user/],
    ['password-sequential', { freshResponses: 0 }, /no fresh answer/],
    ['password-sequential', { accessTokenAgeMs: 0 }, /fewer than 2 starts/],
    ['isolation-first-user', { shownIdentities: [] }, /no identity was seen/],
    ['isolation-first-user', { shownIdentities: [OTHER] }, /another identity/],
    ['isolation-first-user', { otherIdentity: OTHER }, /not checked against each other/],
    ['isolation-first-user', { evidence: { ...CLEAN, textHits: 1 } }, /planted secret/],
    ['isolation-first-user', { evidence: { ...CLEAN, barHits: 1 } }, /planted secret/],
    ['isolation-first-user', { evidence: { ...CLEAN, barControls: 0 } }, /control was not found/],
    ['isolation-first-user', { evidence: { ...CLEAN, pictures: 1 } }, /evidence of this user has no picture/],
    ['isolation-first-user', { evidence: UNUSED }, /evidence of this user was empty/],
    ['isolation-first-user', { evidence: { ...UNUSED, files: 3, emptyFiles: 1 } }, /evidence of this user was empty/],
    ['isolation-first-user', { storage: { ...CLEAN, textControls: 0 } }, /control was not found/],
    ['isolation-first-user', { storage: UNUSED }, /storage of this user was empty/],
    ['isolation-first-user', { planted: { ...PLANTED, evidence: CLEAN } }, /no bars were planted/],
    ['isolation-first-user', { planted: { ...PLANTED, storage: CLEAN } }, /no text was planted/],
    ['private-phase', { leftovers: UNUSED }, /what the sign-in left was empty/],
    ['private-phase', { secretsTyped: 0 }, /nothing was typed/],
    ['private-phase', { leftovers: { ...CLEAN, unreadable: 1 } }, /cannot be searched/],
    ['deletion', { usesGranted: 1 }, /could be used/],
    ['deletion', { usesAsked: 0 }, /not asked for again/],
    ['deletion', { steps: [...DELETION_STEPS].toReversed() }, /another order/],
    ['deletion', { steps: DELETION_STEPS.slice(1) }, /steps are missing/],
    ['deletion', { startsAfterCrash: 1 }, /started again without a crash/],
    ['deletion', { left: { jobs: 0, mounts: 1, passphrases: 0, images: 0 } }, /mounts are left/],
    ['deletion-crash-after-unmount', { crashedAfter: 'stop-jobs' }, /another point/],
    ['deletion-crash-after-unmount', { startsAfterCrash: 0 }, /did not finish/],
  ];
  for (const [caseId, change, reason] of wrong) {
    const result = decide(changeCase(complete, caseId, change));
    assert.equal(result.verdict, 'failed', String(reason));
    assert.match(result.failures.join(), reason);
  }
});

test('isolation is about the user and the build of the sequential starts', () => {
  const [third, fourth] = ['d'.repeat(64), 'e'.repeat(64)];
  const strangers = changeCase(
    changeCase(complete, 'isolation-first-user', {
      ownIdentity: third,
      otherIdentity: fourth,
      shownIdentities: [third],
    }),
    'isolation-second-user',
    { ownIdentity: fourth, otherIdentity: third, shownIdentities: [fourth] },
  );
  assert.deepEqual(decide(strangers).failures, ['neither of the two users is the one of the sequential starts']);
  for (const caseId of ['isolation-second-user', 'private-phase', 'deletion', 'deletion-crash-after-unmount']) {
    const withBuild = (buildDigest: string | null) =>
      complete.map((row) => (row.caseId === caseId ? { ...row, buildDigest } : row));
    assert.match(decide(withBuild(null)).failures.join(), /names no build/, caseId);
    assert.match(decide(withBuild(OTHER)).failures.join(), /another build than the sequential starts/, caseId);
  }
});

test('a deletion runs in order, and after a crash from the next step or before', () => {
  const [refuse, stop, unmount, passphrase, image] = DELETION_STEPS;
  const cases: [string, (typeof DELETION_STEPS)[number][], boolean][] = [
    ['deletion', [refuse, stop, stop, unmount, passphrase, image], false],
    ['deletion', [refuse, stop, unmount, passphrase, image, refuse], false],
    ['deletion', [...DELETION_STEPS, ...DELETION_STEPS], false],
    ['deletion-crash-after-stop-jobs', [refuse, stop, unmount, passphrase, image], true],
    ['deletion-crash-after-stop-jobs', [refuse, stop, stop, unmount, passphrase, image], true],
    ['deletion-crash-after-stop-jobs', [refuse, stop, ...DELETION_STEPS], true],
    ['deletion-crash-after-stop-jobs', [refuse, stop, passphrase, image], false],
    ['deletion-crash-after-stop-jobs', [refuse, stop, unmount, ...DELETION_STEPS], false],
    ['deletion-crash-after-stop-jobs', [stop, refuse, ...DELETION_STEPS], false],
    ['deletion-crash-after-stop-jobs', [refuse, stop, unmount, passphrase, image, unmount], false],
    ['deletion-crash-after-stop-jobs', [refuse, stop, unmount, passphrase], false],
  ];
  for (const [caseId, steps, isRight] of cases) {
    const { verdict, failures } = decide(changeCase(complete, caseId, { steps }));
    assert.equal(verdict, isRight ? 'passed' : 'failed', `${caseId}: ${steps.join()}`);
    if (!isRight) assert.match(failures.join(), /steps are missing or in another order/);
  }
});

test('an upgrade is another build that starts from the original state as the original user', () => {
  const upgraded = (change: Partial<Start>, buildDigest: string | null = OTHER): Rows => [
    ...complete,
    ...complete
      .filter(({ caseId }) => caseId === 'password-sequential')
      .map((row) => ({
        ...row,
        caseId: 'upgraded-build',
        recordedAt: '2027-01-02T01:00:00.000Z',
        buildDigest,
        evidence: { ...row.evidence, ...change } as SignInEvidence,
      })),
  ];
  const cases: [Rows, RegExp | null][] = [
    [upgraded({}), null],
    [upgraded({}, complete[0]?.buildDigest), /original build/],
    [upgraded({}, null), /missing build digest/],
    [upgraded({ savedStateDigest: OTHER }), /with the original build: the starts used different saved states/],
    [
      upgraded({ savedStateDigest: OTHER, wantedIdentity: OTHER, shownIdentity: OTHER }),
      /with the original build: .*different users/,
    ],
    [upgraded({ showsSignedOut: true }), /signed out/],
    [upgraded({ accessTokenAgeMs: 0 }), /fewer than 2 starts/],
  ];
  for (const [rows, reason] of cases) {
    const { verdict, measures } = decide(rows);
    const methods = measures.methods as Record<string, string>;
    assert.deepEqual(
      [verdict, methods['upgraded-build']],
      ['passed', reason ? 'not proven' : 'proven'],
      String(reason),
    );
    const reasons = (measures.whyNotUpgraded as string[]).join();
    if (reason) assert.match(reasons, reason);
    else assert.equal(reasons, '');
  }
  assert.equal(decide(upgraded({ shownIdentity: OTHER })).verdict, 'failed');
});

test('the simulation never proves more than a pending gate', async () => {
  const result = decide(await makeRows<SignInEvidence>(SIGN_IN_RULES));
  assert.deepEqual([result.verdict, result.measures.reuseLevel], ['pending', 'concurrent']);
});

test('every simulated fault fails the gate', async () => {
  for (const fault of SIGN_IN_SIMULATION.faults) {
    assert.equal(
      decide(asDevice(await makeRows<SignInEvidence>({ ...SIGN_IN_RULES, fault }))).verdict,
      'failed',
      fault,
    );
  }
});
