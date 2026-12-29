// What no evidence of G2 to G6 can get around. Shown with G5, because its rules are the same for every origin.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { type AttemptRow, GATE_IDS, parseAttemptRows } from '../gates/attempt-row.ts';
import { type Context, decideGate } from '../gates/decide.ts';
import { readPrerequisite } from '../gates/prerequisite.ts';
import { drawBars } from '../gates/recording/canary.ts';
import { decodePng, encodePng } from '../gates/recording/png.ts';
import { REVIEWED_COLLECTORS } from '../gates/reviewed-collectors.ts';
import { SIGN_IN_RULES, type SignInEvidence } from '../gates/sign-in/sign-in-rules.ts';
import { APPROVED, asDevice, makeRows } from './gates-samples.ts';

type Row = AttemptRow<SignInEvidence>;
const simulated = await makeRows<SignInEvidence>(SIGN_IN_RULES);
const complete = asDevice(simulated);
const decide = (rows: Row[], context: Context = APPROVED) => decideGate(SIGN_IN_RULES, rows, context);
const changeFirst = (change: Partial<Row>) => complete.map((row, index) => (index === 0 ? { ...row, ...change } : row));
const inRun = (run: number, rows: Row[] = complete) =>
  rows.map((row) => ({ ...row, run, recordedAt: row.recordedAt.replace('2027-01-02', `2027-01-0${run + 1}`) }));

test('passes only when every lock is open', () => {
  assert.equal(decide(complete).verdict, 'passed');
  const locks: [Partial<Context>, string][] = [
    [{ reviewedCollectors: [] }, 'no reviewed collector for G5 made this'],
    [{ toolDigest: 'd'.repeat(64) }, 'the tools have changed since this run'],
    [{ prerequisite: null }, 'G1 has not passed'],
    [{ prerequisite: { isPassed: false, setup: {}, finishedAt: '' } }, 'G1 has not passed'],
    [
      { prerequisite: { isPassed: true, setup: { os: 'other' }, finishedAt: '2027-01-01T00:00:00.000Z' } },
      'G1 passed on another setup',
    ],
    [
      { prerequisite: { isPassed: true, setup: {}, finishedAt: '2027-01-03T00:00:00.000Z' } },
      'older than the pass of G1',
    ],
  ];
  for (const [change, blocker] of locks) {
    const result = decide(complete, { ...APPROVED, ...change });
    assert.deepEqual([result.verdict, result.blockers], ['pending', [blocker]]);
  }
});

test('simulated evidence never passes, not even with every other lock open', () => {
  const result = decide(simulated);
  assert.deepEqual([result.verdict, result.meetsThresholds], ['pending', true]);
  assert.deepEqual(result.blockers, ['simulated evidence cannot pass a gate']);
});

test('no collector is reviewed yet, so nothing can pass today', () => {
  for (const gate of GATE_IDS) assert.deepEqual(REVIEWED_COLLECTORS[gate], []);
});

test('a missing attempt keeps the gate open, for every row', () => {
  for (const row of complete) {
    const result = decide(complete.filter((other) => other !== row));
    assert.notEqual(result.verdict, 'passed', row.caseId);
    assert.equal(result.missing.length, 1, row.caseId);
  }
  assert.deepEqual([decide([]).verdict, decide([]).problems[0]], ['invalid', 'the run has no rows']);
});

test('refuses attempts that are doubled, unplanned, surplus or from another setup', () => {
  const [first] = complete;
  assert.ok(first);
  const last = { ...first, recordedAt: '2027-01-02T01:00:00.000Z' };
  const problemsOf = (rows: Row[]) => {
    const result = decide(rows);
    assert.equal(result.verdict, 'invalid');
    return result.problems.join();
  };
  assert.match(problemsOf([...complete, last]), /recorded twice/);
  assert.match(problemsOf([...complete, { ...last, attempt: 6 }]), /more attempts than planned/);
  const unplanned = problemsOf([...complete, { ...last, caseId: 'hunter2' }]);
  assert.match(unplanned, /not planned/);
  assert.doesNotMatch(unplanned, /hunter2/);
  assert.match(problemsOf(changeFirst({ origin: 'simulated' })), /more than one setup/);
  assert.match(problemsOf(changeFirst({ toolDigest: 'd'.repeat(64) })), /more than one setup/);
  assert.match(problemsOf(changeFirst({ setup: { ...first.setup, os: 'other' } })), /more than one setup/);
  assert.match(problemsOf(complete.map((row) => ({ ...row, setup: { os: 'one' } }))), /setup is incomplete/);
  assert.match(problemsOf(complete.map((row) => ({ ...row, planDigest: 'd'.repeat(64) }))), /names a plan file/);
  assert.match(problemsOf(complete.toReversed()), /order they were recorded/);
});

test('takes one run as a whole and does not let a second try hide a failure', async () => {
  const broken = asDevice(await makeRows<SignInEvidence>({ ...SIGN_IN_RULES, fault: 'shared-storage' }));
  const secondTry = decide([...broken, ...inRun(2)]);
  assert.equal(secondTry.verdict, 'pending');
  assert.deepEqual(secondTry.blockers, ['an earlier run of the same tools and setup failed']);
  assert.equal(secondTry.earlierRuns[0]?.failures, 2);
  for (const changed of [
    { toolDigest: 'd'.repeat(64) },
    { collectorDigest: 'e'.repeat(64) },
    { probeRevision: 'f'.repeat(40) },
  ]) {
    const beforeFix = broken.map((row) => ({ ...row, ...changed }));
    assert.equal(decide([...beforeFix, ...inRun(2)]).verdict, 'passed');
  }
  const dirty = broken.map((row) => ({ ...row, probeRevision: row.probeRevision + '-dirty' }));
  assert.equal(decide([...dirty, ...inRun(2)]).verdict, 'pending');
  assert.match(decide(inRun(2)).problems.join(), /a run is missing/);
  assert.equal(decide([...complete, ...inRun(2, complete.slice(1))]).verdict, 'pending', 'nothing carries over');
});

test('a failure counts even when the evidence is incomplete or broken', async () => {
  const broken = asDevice(await makeRows<SignInEvidence>({ ...SIGN_IN_RULES, fault: 'password-in-log' }));
  assert.equal(decide(broken.slice(5)).verdict, 'failed');
  assert.equal(decide(broken.toReversed()).verdict, 'failed');
});

test('a line that is not exactly an attempt makes the file worthless and is never repeated', () => {
  const [row] = complete;
  assert.ok(row);
  const parse = (text: string) => parseAttemptRows(text, 'G5', SIGN_IN_RULES.isEvidence);
  assert.equal(parse(JSON.stringify(row) + '\n').length, 1);
  const secret = 'hunter2';
  const wrong: unknown[] = [
    null,
    [],
    { ...row, verdict: 'passed' },
    { ...row, note: secret },
    { ...row, evidence: { ...row.evidence, note: secret } },
    { ...row, evidence: { ...row.evidence, isPassed: true } },
    { ...row, evidence: { ...row.evidence, freshResponses: -1 } },
    { ...row, evidence: { ...row.evidence, shownIdentity: secret } },
    { ...row, evidence: undefined },
    { ...row, gate: 'G4' },
    { ...row, attempt: 0 },
    { ...row, run: 1.5 },
    { ...row, recordedAt: `Jan 1 2027 (${secret})` },
    { ...row, setup: { os: `/Users/${secret}` } },
    { ...row, setup: { os: `${secret}@example.com` } },
  ];
  for (const value of wrong) {
    assert.throws(
      () => parse(JSON.stringify(value) + '\n'),
      (error: Error) => /Line 1 .* not an attempt of G5/.test(error.message) && !error.message.includes(secret),
      JSON.stringify(value).slice(0, 80),
    );
  }
  assert.throws(() => parse(''), /empty/);
  assert.throws(() => parse(JSON.stringify(row)), /cut off/);
  assert.throws(() => parse(JSON.stringify(row) + '\n\n'), /Line 2/);
});

const CLI = path.join(import.meta.dirname, '../gates/cli.ts');
function runCli(...args: string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

test('the latest G1 observation is compared by instant, including UTC offsets', async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-gate-time-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'trial.jsonl');
  const trial = await readFile(path.join(import.meta.dirname, '../g1-trial.jsonl'), 'utf8');
  await writeFile(file, trial.replace(/"recordedAt":"[^"]+"/, '"recordedAt":"2026-12-27T23:59:00.000-08:00"'));
  const result = await readPrerequisite(file, file);
  assert.equal(Date.parse(result.finishedAt), Date.parse('2026-12-28T07:59:00.000Z'));
});

test('the scanner rejects screenshots with no pixels', () => {
  for (const [width, height] of [
    [0, 1],
    [1, 0],
  ] as const) {
    const picture = encodePng({ width, height, channels: 3, pixels: Buffer.alloc(0) });
    assert.throws(() => decodePng(picture), /Unsupported PNG/);
  }
});

test('a failed simulation leaves neither a new plan nor a new rows file', async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-gate-plan-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const existing = path.join(folder, 'existing');
  const fresh = path.join(folder, 'fresh');
  await writeFile(existing, 'keep');
  for (const [plan, rows] of [
    [fresh, existing],
    [existing, fresh],
    [fresh, fresh],
  ] as const) {
    assert.equal(runCli('simulate', '--gate', 'G3', '--plan', plan, '--out', rows).status, 2);
    assert.deepEqual(await readdir(folder), ['existing']);
    assert.equal(await readFile(existing, 'utf8'), 'keep');
  }
});

test('the command writes and judges a run, and a device label does not help it', async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-gate-cli-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const rows = path.join(folder, 'g6.jsonl');
  assert.equal(runCli('simulate', '--gate', 'G6', '--out', rows).status, 0);
  assert.equal(runCli('simulate', '--gate', 'G6', '--out', rows).status, 2, 'overwrites nothing');
  const evaluate = (file: string, ...more: string[]) => {
    const { status, stdout } = runCli('evaluate', '--gate', 'G6', '--rows', file, ...more);
    return { status, ...(JSON.parse(stdout) as ReturnType<typeof decideGate>) };
  };
  const honest = evaluate(rows);
  assert.deepEqual([honest.status, honest.verdict, honest.meetsThresholds], [1, 'pending', true]);
  assert.equal(runCli('evaluate', '--gate', 'G6', '--rows', rows, '--fault', 'ignored').status, 2);

  const relabelled = path.join(folder, 'relabelled.jsonl');
  const text = (await readFile(rows, 'utf8'))
    .replaceAll('"simulated"', '"device"')
    .replaceAll('"virtual"', '"monotonic"');
  await writeFile(relabelled, text);
  const g1Rows = path.join(import.meta.dirname, '../g1-trial.jsonl');
  const claimed = evaluate(relabelled, '--g1-rows', g1Rows, '--g1-studio', g1Rows);
  assert.deepEqual([claimed.status, claimed.verdict, claimed.meetsThresholds], [1, 'pending', true]);
  assert.deepEqual(claimed.blockers, ['no reviewed collector for G6 made this', 'G1 has not passed']);
});

test('wrong use ends with 2 and repeats no path', () => {
  const wrong = [
    [],
    ['toString'],
    ['cases', '--gate', 'G5', '--out', '/hunter2'],
    ['evaluate'],
    ['evaluate', '--gate', 'G1', '--rows', '/hunter2'],
    ['evaluate', '--gate', 'G2', '--rows', '/hunter2'],
    ['evaluate', '--gate', 'G3', '--rows', '/hunter2'],
    ['evaluate', '--gate', 'G2', '--rows', '/hunter2', '--g1-rows', '/hunter2'],
    ['evaluate', '--gate', 'G2', '--passed', '/hunter2'],
    ['simulate', '--gate', 'G2', '--out', '/hunter2/x', '--fault', 'hunter2'],
    ['scan', '--folder', '/hunter2', '--canaries', '/hunter2'],
  ];
  for (const args of wrong) {
    const { status, stdout, stderr } = runCli(...args);
    assert.equal(status, 2, args.join(' '));
    assert.doesNotMatch(stdout + stderr, /hunter2/);
  }
});

test('the scan command finds a planted secret and refuses what it cannot search', async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'probe-gate-scan-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  const [canaryFile, searched] = [path.join(folder, 'canaries.json'), await mkdtemp(path.join(folder, 'searched-'))];
  assert.equal(runCli('canaries', '--out', canaryFile).status, 0);
  const { texts, controlText, controlBars } = JSON.parse(await readFile(canaryFile, 'utf8')) as {
    texts: string[];
    controlText: string;
    controlBars: number[];
  };
  const scanPictures = () => runCli('scan', '--folder', searched, '--canaries', canaryFile);
  const scan = () => runCli('scan', '--folder', searched, '--canaries', canaryFile, '--text-only');
  assert.equal(scan().status, 1, 'an empty folder proves nothing');
  await writeFile(path.join(searched, 'control'), controlText);
  assert.equal(scanPictures().status, 1, 'missing image control');
  assert.equal(scan().status, 0);
  const picture = path.join(searched, 'control.png');
  await writeFile(picture, encodePng(drawBars(controlBars, 5)));
  assert.equal(scanPictures().status, 0);
  assert.equal(scan().status, 1, 'a picture rules out text-only mode');
  await rm(picture);
  await symlink(canaryFile, path.join(searched, 'link'));
  assert.equal(scan().status, 1, 'a link is not followed and not ignored');
  await rm(path.join(searched, 'link'));
  await writeFile(path.join(searched, 'log'), `password=${texts[1]}`);
  const leaked = scan();
  assert.equal(leaked.status, 1);
  assert.doesNotMatch(leaked.stdout, /probe-canary|searched-/);
});
