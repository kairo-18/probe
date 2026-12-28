// What counts as evidence for G1. Made-up rows, and the real ones of run 1. No Android tools.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { CLEANUP_CASE, PENDING, RUNNABLE, UNPROVEN } from '../ownership/cases.ts';
import { type G1Row, type RecordedRow, parseRows } from '../ownership/evidence.ts';
import { requiredChecks } from '../ownership/required-checks.ts';
import { bindToRun } from '../ownership/studio-binding.ts';
import { decideG1, digestRun } from '../ownership/verdict.ts';

const RESULTS = path.join(import.meta.dirname, '../g1-results.jsonl');
const RUN_1_FILE = 'f7d4a24d3fc32417f279b1cf8638698651355963382aa9cb3d7cc0116a820327';
const RUN_1_RUNNER = '531ad8387c902148bf1d6d6bd3df7db3c1884f34f3713abd903c6cc6ed51e7ff';
const RUNNER = 'a'.repeat(64);
const SETUP = {
  os: 'darwin-1',
  host: 'arm64 chip',
  node: '24',
  emulator: '36.1.9',
  image: 'image',
  platformTools: '36.0.0',
  fixtureSource: 'source',
  appium: '4',
  uiautomator2: '10',
};
const STUDIO = { version: 'AI-1', build: '1', platformTools: '37.0.3', adbDigest: 'e'.repeat(64), adbProtocol: '0029' };

function record(row: G1Row): RecordedRow {
  return { row, line: JSON.stringify(row) };
}

function makeRow(caseId: string, run: number, observed: G1Row['observed'] = 'passed'): G1Row {
  const { person, measured } = requiredChecks(caseId);
  const checks = [
    ...measured.map((name) => ({ name, isPassed: true })),
    ...person.map((name) => ({ name, isPassed: true, source: 'person' as const })),
  ];
  return {
    gate: 'G1',
    run,
    caseId,
    attempt: run,
    recordedAt: `2027-01-0${run}T00:00:00.000Z`,
    probeRevision: 'b'.repeat(40),
    runnerDigest: RUNNER,
    setup: SETUP,
    buildDigest: 'c'.repeat(64),
    expected: 'passed',
    observed,
    reason: observed === 'passed' ? null : 'reason',
    checks: observed === 'not-run' ? [] : checks,
    observations: {},
    timingsMs: {},
  };
}

function makeRun(run = 1, change: (row: G1Row) => G1Row = (row) => row) {
  const measured = [...RUNNABLE.map(({ id }) => id), CLEANUP_CASE].map((id) => makeRow(id, run));
  const open = [...PENDING, ...UNPROVEN].map(({ id }) => makeRow(id, run, 'not-run'));
  return [...measured, ...open].map((row) => record(change(row)));
}

function makeStudio(automated: RecordedRow[], run = 1, change: (row: G1Row) => G1Row = (row) => row) {
  const automatedRun = { run, digest: digestRun(automated, run) };
  return PENDING.map(({ id }) => {
    const row = { ...makeRow(id, run), recordedAt: `2027-01-0${run}T01:00:00.000Z`, automatedRun, studio: STUDIO };
    return record(change(row));
  });
}

function decide(automated: RecordedRow[], studio: RecordedRow[] = [], run?: number) {
  return decideG1({ automated, studio, runnerDigest: RUNNER, ...(run && { run }) });
}

const changeCase = (caseId: string, change: Partial<G1Row>) => (row: G1Row) =>
  row.caseId === caseId ? { ...row, ...change } : row;

test('passes only with one whole run and both Studio orders of that run, and still proves nothing about phones', () => {
  const automated = makeRun();
  assert.equal(decide(automated).verdict, 'pending');
  assert.deepEqual(
    decide(automated).pending,
    PENDING.map(({ id }) => id),
  );
  assert.equal(decide(automated, makeStudio(automated).slice(0, 1)).verdict, 'pending');
  const complete = decide(automated, makeStudio(automated));
  assert.deepEqual([complete.verdict, complete.problems], ['passed', []]);
  assert.deepEqual([complete.scope, complete.unproven], ['emulators-only', ['usb-and-network-devices']]);
  assert.equal(complete.confirmedByPerson.length, 8);
  assert.equal(decide([]).verdict, 'invalid');
});

test('a pass without its exact checks is no pass', () => {
  const checks = makeRow('pause', 1).checks;
  const [first = { name: '', isPassed: false }, ...others] = checks;
  const wrong: Partial<G1Row>[] = [
    { checks: [] },
    { checks: others },
    { checks: [...checks, first] },
    { checks: [{ name: 'something else', isPassed: true }, ...others] },
    { checks: [{ ...first, source: 'person' }, ...others] },
    { reason: 'broke' },
  ];
  for (const change of wrong) {
    const automated = makeRun(1, changeCase('pause', change));
    const result = decide(automated, makeStudio(automated));
    assert.equal(result.verdict, 'invalid', JSON.stringify(change).slice(0, 80));
    assert.ok(!result.passed.includes('pause'));
  }
  const isFalse = { checks: [{ ...first, isPassed: false }, ...others] };
  assert.equal(decide(makeRun(1, changeCase('pause', isFalse))).verdict, 'failed');
  assert.equal(decide(makeRun(1, changeCase('pause', { observed: 'failed' }))).verdict, 'failed');
});

test('refuses a run that is mixed, incomplete or has a case twice', () => {
  const automated = makeRun();
  const second = record({ ...makeRow('pause', 1), attempt: 2 });
  assert.equal(decide([...automated, second]).verdict, 'invalid');
  assert.equal(decide(automated.slice(1)).verdict, 'invalid');
  const mixes: Partial<G1Row>[] = [
    { setup: { ...SETUP, node: '25' } },
    { buildDigest: 'd'.repeat(64) },
    { runnerDigest: 'd'.repeat(64) },
    { probeRevision: 'd'.repeat(40) },
  ];
  for (const change of mixes) assert.equal(decide(makeRun(1, changeCase('pause', change))).verdict, 'invalid');
  // Labels alone, as rows of an automated run.
  for (const { id } of [...PENDING, ...UNPROVEN]) {
    const claimed = changeCase(id, { observed: 'passed', reason: null, checks: [{ name: 'fine', isPassed: true }] });
    assert.equal(decide(makeRun(1, claimed)).verdict, 'invalid');
  }
});

test('refuses Studio evidence that is stale, unrelated, from another setup or doubled', () => {
  const automated = makeRun();
  const wrong: Partial<G1Row>[] = [
    { automatedRun: { run: 1, digest: 'd'.repeat(64) } },
    { run: 7, automatedRun: { run: 7, digest: digestRun(automated, 1) } },
    { recordedAt: '2026-01-01T00:00:00.000Z' },
    { runnerDigest: 'd'.repeat(64) },
    { probeRevision: 'd'.repeat(40) },
    { buildDigest: null },
    { setup: { ...SETUP, os: 'darwin-2' } },
    { setup: { ...SETUP, fixtureSource: 'other' } },
    { setup: {} },
    { studio: null },
    { studio: { ...STUDIO, version: 'AI-2' } },
    { studio: { ...STUDIO, platformTools: SETUP.platformTools } },
    { checks: makeRow('studio-probe-first', 1).checks.map(({ name, isPassed }) => ({ name, isPassed })) },
  ];
  for (const change of wrong) {
    const studio = makeStudio(automated, 1, changeCase('studio-probe-first', change));
    assert.equal(decide(automated, studio).verdict, 'invalid', JSON.stringify(change).slice(0, 80));
  }
  const studio = makeStudio(automated);
  const [again] = studio.map(({ row }) => record({ ...row, attempt: 2 }));
  assert.equal(decide(automated, [...studio, ...(again ? [again] : [])]).verdict, 'invalid');
  const failedBefore = makeStudio(automated, 1, changeCase('studio-probe-first', { observed: 'failed' }));
  assert.equal(decide(automated, [...failedBefore, ...(again ? [again] : [])]).verdict, 'failed');
});

test('nothing carries over to a later run, and earlier attempts stay visible', () => {
  const first = makeRun(1);
  const both = [...first, ...makeRun(2)];
  const ofFirst = makeStudio(first);
  const latest = decide(both, ofFirst);
  assert.deepEqual([latest.run, latest.verdict, latest.pending.length], [2, 'pending', 2]);
  assert.ok(latest.recorded.some(({ run, caseId }) => run === 1 && caseId === 'studio-probe-first'));
  const older = decide(both, ofFirst, 1);
  assert.deepEqual([older.verdict, older.blockers], ['pending', ['a later run exists']]);
  assert.equal(decide(both.slice(1)).verdict, 'invalid', 'an earlier attempt was removed');
});

test('a Studio check starts only for the latest whole run of the same code, commit and setup', () => {
  const automated = makeRun();
  const present = { setup: SETUP, probeRevision: 'b'.repeat(40), runnerDigest: RUNNER };
  const bind = (rows: RecordedRow[], studio: RecordedRow[] = [], now = present) =>
    bindToRun({ automated: rows, studio }, 'studio-studio-first', now);
  const studio = makeStudio(automated);
  assert.deepEqual(bind(automated).automatedRun, { run: 1, digest: digestRun(automated, 1) });
  assert.equal(bind(automated, studio.slice(0, 1)).attempt, 1);
  assert.throws(() => bind(automated, studio), /not a complete/);
  assert.throws(
    () =>
      bind(
        automated,
        studio.slice(1).map(({ row }) => record(row)),
      ),
    /already has a result/,
  );
  assert.throws(() => bind([]), /not a complete/);
  assert.throws(() => bind(makeRun(1, changeCase('pause', { observed: 'failed' }))), /not a complete/);
  assert.throws(() => bind(automated, [], { ...present, runnerDigest: 'd'.repeat(64) }), /not a complete/);
  assert.throws(() => bind(automated, [], { ...present, probeRevision: 'd'.repeat(40) }), /another commit/);
  assert.throws(() => bind(automated, [], { ...present, setup: { ...SETUP, os: 'other' } }), /another commit/);
});

test('refuses a results file with a line that is not a whole row', () => {
  const row = makeRow('pause', 1);
  assert.equal(parseRows(JSON.stringify(row) + '\n').length, 1);
  const wrong = [
    '\n',
    '{}\n',
    JSON.stringify(row),
    JSON.stringify({ ...row, checks: undefined }) + '\n',
    JSON.stringify({ ...row, checks: [{ name: 'x', isPassed: 'yes' }] }) + '\n',
    // What the first version of the Studio check wrote.
    JSON.stringify({ gate: 'G1', recordedAt: row.recordedAt, caseId: 'studio-probe-first', observed: 'passed' }) + '\n',
  ];
  for (const text of wrong) assert.throws(() => parseRows(text), /results file/);
});

test('run 1 is unchanged, stays pending and is never taken for a run of today’s code', async () => {
  const bytes = await readFile(RESULTS);
  const lines = bytes.toString('utf8').split('\n').slice(0, 10);
  const firstRun = lines.map((line) => line + '\n').join('');
  assert.equal(createHash('sha256').update(firstRun).digest('hex'), RUN_1_FILE);
  const automated = parseRows(firstRun);
  assert.equal(automated.length, 10);
  const command = path.join(import.meta.dirname, '../ownership/evaluate.ts');
  const evaluate = (...args: string[]) => spawnSync(process.execPath, [command, ...args], { encoding: 'utf8' });
  const result = evaluate('--run', '1');
  assert.equal(result.status, 1);
  const answer = JSON.parse(result.stdout) as ReturnType<typeof decideG1>;
  assert.deepEqual([answer.verdict, answer.problems, answer.passed], ['pending', [], []]);
  assert.deepEqual([answer.runnerDigest, answer.recorded.length], [RUN_1_RUNNER, RUNNABLE.length + 1]);
  assert.ok(answer.blockers.includes('the runner has changed since this run'));
  assert.equal(evaluate('--rows', '/nowhere').status, 2);
  assert.equal(evaluate('--run', 'x').status, 2);
});
