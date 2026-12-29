import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttemptRow } from '../gates/attempt-row.ts';
import { decideGate } from '../gates/decide.ts';
import type { HarnessEvent, HarnessEvidence } from '../gates/harness/harness-evidence.ts';
import { HARNESS_RULES } from '../gates/harness/harness-rules.ts';
import { HARNESS_SIMULATION } from '../gates/harness/harness-simulation.ts';
import { APPROVED, asDevice, changeCase, makeRows } from './gates-samples.ts';

type Rows = AttemptRow<HarnessEvidence>[];
const load = async (fault?: string) => {
  const rows = asDevice(await makeRows<HarnessEvidence>({ ...HARNESS_RULES, ...(fault && { fault }) }));
  return rows.map((row) => ({ ...row, evidence: { ...row.evidence, clock: 'monotonic' as const } }));
};
const decide = (rows: Rows) => decideGate(HARNESS_RULES, rows, APPROVED);
const complete = await load();
const directOnly = complete.filter(({ caseId }) => caseId.includes('-direct-'));

function changeEvents(caseId: string, change: (events: HarnessEvent[]) => HarnessEvent[]) {
  const events = directOnly.find((row) => row.caseId === caseId)?.evidence.events ?? [];
  return changeCase<HarnessEvidence>(directOnly, caseId, { events: change(events) });
}

test('one whole route per harness is enough, and the fallback is asked for only when needed', async () => {
  assert.equal(decide(directOnly).verdict, 'passed');
  const limited = await load('pi-default-timeout');
  const result = decide(limited);
  assert.equal(result.verdict, 'passed');
  assert.deepEqual(result.measures.passedRoutes, { pi: ['job'], opencode: ['direct', 'job'] });
  assert.match(JSON.stringify(result.measures.findings), /pi-direct-hold-60 #1: the harness gave up waiting/);
  assert.match(JSON.stringify(result.measures.fallbackCost), /"extraModelTurns":\d+,"tokens":[1-9]/);
  const withoutFallback = decide(limited.filter(({ caseId }) => caseId.includes('-direct-')));
  assert.deepEqual([withoutFallback.verdict, withoutFallback.missing.length], ['pending', 8]);
  assert.ok(withoutFallback.missing.every((text) => text.startsWith('pi-job-')));
});

test('half of one route and half of the other make no route', () => {
  const mixed = changeCase<HarnessEvidence>(complete, 'pi-direct-hold-90', { activeMsDuringHold: 1 });
  assert.equal(decide(mixed).verdict, 'passed', 'the job route is whole');
  const neither = changeCase<HarnessEvidence>(mixed, 'pi-job-stop', { activeMsDuringHold: 1 });
  const result = decide(neither);
  assert.equal(result.verdict, 'failed');
  assert.match(result.failures.join(), /pi: no route passed/);
});

test('a direct route needs one call, one answer, the right length and no charge', () => {
  const without = (kind: HarnessEvent['kind']) => (events: HarnessEvent[]) =>
    events.filter((event) => event.kind !== kind);
  const twice = (kind: HarnessEvent['kind']) => (events: HarnessEvent[]) =>
    events.flatMap((event) => (event.kind === kind ? [event, event] : [event]));
  const wrong: [Rows, RegExp][] = [
    [changeEvents('pi-direct-hold-60', twice('restart-called')), /2 restarts/],
    [changeEvents('pi-direct-hold-60', twice('restart-answered')), /not exactly one answer/],
    [changeEvents('pi-direct-hold-60', without('restart-answered')), /not exactly one answer/],
    [changeEvents('pi-direct-hold-60', without('next-call')), /did not go on/],
    [changeEvents('pi-direct-hold-60', without('device-ready')), /not ready exactly once/],
    [changeEvents('pi-direct-deadline', without('report-refused')), /nobody tried to report/],
    [changeEvents('pi-direct-pause', without('pause-confirmed')), /pause waited/],
    [changeEvents('pi-direct-steer', without('steer-delivered')), /not delivered/],
    [changeEvents('pi-direct-stop', without('restart-cancelled')), /stopping took longer/],
    [changeEvents('pi-direct-stop', () => []), /no restart was asked for/],
    [changeCase<HarnessEvidence>(directOnly, 'pi-direct-hold-60', { tokensDuringHold: 1 }), /used tokens/],
    [changeCase<HarnessEvidence>(directOnly, 'pi-direct-hold-60', { toolTimeoutMs: 60_000 }), /timeout of 240 s/],
    [changeCase<HarnessEvidence>(directOnly, 'pi-direct-hold-60', { plannedHoldMs: 70_000 }), /shorter than planned/],
  ];
  // The recording of a shorter hold cannot stand in for a longer one.
  const short = directOnly.find(({ caseId }) => caseId === 'pi-direct-hold-60');
  assert.ok(short);
  wrong.push([changeCase(directOnly, 'pi-direct-hold-180', short.evidence), /planned too short/]);
  for (const [rows, reason] of wrong) {
    const result = decide(rows);
    assert.notEqual(result.verdict, 'passed', String(reason));
    assert.match(JSON.stringify([result.measures.findings, result.problems]), reason);
  }
});

test('refuses events out of order and a clock that does not fit', () => {
  assert.equal(decide(changeEvents('pi-direct-hold-60', (events) => events.toReversed())).verdict, 'invalid');
  assert.equal(
    decide(changeCase<HarnessEvidence>(directOnly, 'pi-direct-hold-60', { clock: 'virtual' })).verdict,
    'invalid',
  );
});

test('the answer must belong to the open call, even on the fallback route', async () => {
  const wrong = changeEvents('pi-direct-hold-60', (events) =>
    events.map((event) => (event.kind === 'restart-answered' ? { ...event, callId: 'call-99' } : event)),
  );
  assert.notEqual(decide(wrong).verdict, 'passed');
  const fallback = await load('pi-default-timeout');
  const target = fallback.find((row) => row.caseId === 'pi-job-hold-90')!;
  const [first, second] = target.evidence.events.filter((event) => event.kind === 'wait-answered');
  assert.ok(first && second);
  [first.callId, second.callId] = [second.callId, first.callId];
  assert.equal(decide(fallback).verdict, 'failed');
});

test('a refusal before the deadline and cancellation before Stop prove neither action', () => {
  const early = (kind: HarnessEvent['kind']) => (events: HarnessEvent[]) =>
    events
      .map((event) => (event.kind === kind ? { ...event, atMs: 2000 } : event))
      .sort((left, right) => left.atMs - right.atMs);
  assert.notEqual(decide(changeEvents('pi-direct-deadline', early('report-refused'))).verdict, 'passed');
  assert.notEqual(decide(changeEvents('pi-direct-stop', early('restart-cancelled'))).verdict, 'passed');
});

test('two lost routes fail the gate and block a repeat, whatever else is missing', async () => {
  const isLost = ({ caseId }: { caseId: string }) => /^pi-(direct|job)-hold-60$/.test(caseId);
  const partial = complete
    .filter(({ caseId }) => caseId !== 'opencode-job-stop')
    .map((row) => (isLost(row) ? { ...row, evidence: { ...row.evidence, activeMsDuringHold: 1 } } : row));
  const result = decide(partial);
  assert.equal(result.verdict, 'failed');
  assert.equal(result.missing.length, 1);
  assert.match(result.failures.join(), /pi: no route passed.*pi-direct-hold-60.*pi-job-hold-60/);
  assert.doesNotMatch(result.failures.join(), /opencode/);

  const again = complete.map((row) => ({ ...row, run: 2, recordedAt: '2027-01-03T00:00:00.000Z' }));
  const repeated = decide([...partial, ...again]);
  assert.equal(repeated.verdict, 'pending');
  assert.match(repeated.blockers.join(), /an earlier run .* failed/);

  const withoutFallback = partial.filter(({ caseId }) => caseId !== 'pi-job-hold-60');
  assert.deepEqual([decide(withoutFallback).verdict, decide(withoutFallback).failures], ['pending', []]);
});

test('a route that was never tried does not count as failed, and nothing may rest on it', () => {
  const stub = { events: [], toolTimeoutMs: 0, plannedHoldMs: 0 };
  const change = (part: string, evidence: Partial<HarnessEvidence>) =>
    complete.map((row) => (row.caseId.includes(part) ? { ...row, evidence: { ...row.evidence, ...evidence } } : row));
  const stubbed = decide(change('-direct-', stub));
  assert.equal(stubbed.verdict, 'invalid');
  assert.match(stubbed.problems.join(), /pi-direct-hold-60 #1: no restart was asked for/);
  // Neither of the two is a lost route, so nothing is held against the harness.
  assert.deepEqual(decide(change('pi-', stub)).failures, []);
  const [called] = complete.find(({ caseId }) => caseId === 'pi-direct-hold-60')?.evidence.events ?? [];
  assert.ok(called);
  const cutOff = decide(change('pi-direct-hold-60', { events: [called] }));
  assert.equal(cutOff.verdict, 'invalid');
  assert.match(cutOff.problems.join(), /does not show how the restart ended/);
  assert.match(decide(change('pi-job-hold-60', { toolTimeoutMs: 0 })).problems.join(), /timeout is not set/);
  for (const scenario of ['pause', 'steer', 'stop']) {
    const short = decide(change(`-direct-${scenario}`, { plannedHoldMs: 89_999 }));
    assert.match(short.problems.join(), /planned too short/, scenario);
  }
});

test('an aborted hold or early deadline cannot justify a fallback or fail both routes', () => {
  const called: HarnessEvent = { atMs: 1000, kind: 'restart-called', callId: 'call-1', jobId: null };
  for (const scenario of ['hold-60', 'deadline']) {
    for (const kind of ['user-stopped', 'restart-cancelled', 'deadline-reached'] as const) {
      const events = [called, { atMs: 1001, kind, callId: null, jobId: null }];
      const direct = changeCase<HarnessEvidence>(complete, `pi-direct-${scenario}`, { events });
      const both = changeCase<HarnessEvidence>(direct, `pi-job-${scenario}`, { events });
      for (const rows of [direct, both]) {
        const result = decide(rows);
        assert.equal(result.verdict, 'invalid', `${scenario} with ${kind}`);
        assert.deepEqual(result.failures, []);
      }
    }
  }
});

test('the user has to interrupt a call, and stopping has 5 s', () => {
  const move = (kinds: HarnessEvent['kind'][], atMs: number) => (events: HarnessEvent[]) =>
    events
      .map((event) => (kinds.includes(event.kind) ? { ...event, atMs } : event))
      .sort((left, right) => left.atMs - right.atMs);
  const ends: HarnessEvent['kind'][] = ['restart-cancelled', 'harness-ended'];
  assert.equal(decide(changeEvents('pi-direct-stop', move(ends, 36_000))).verdict, 'passed', 'exactly 5 s');
  const slow = decide(changeEvents('pi-direct-stop', move(ends, 36_001)));
  assert.match(JSON.stringify(slow.measures.findings), /pi-direct-stop #1: stopping took longer/);
  const nearEnd = decide(changeEvents('pi-direct-stop', move(['user-stopped', ...ends], 88_000)));
  assert.match(nearEnd.problems.join(), /user-stopped did not happen once during the restart/);

  const jobEvents = (caseId: string) => complete.find((row) => row.caseId === caseId)?.evidence.events ?? [];
  for (const [scenario, kind] of [
    ['pause', 'user-paused'],
    ['stop', 'user-stopped'],
  ] as const) {
    // Between the job and the first wait.
    const events = move([kind], 2000)(jobEvents(`pi-job-${scenario}`));
    const result = decide(changeCase<HarnessEvidence>(complete, `pi-job-${scenario}`, { events }));
    assert.match(result.problems.join(), new RegExp(`${kind} did not happen during a call`));
  }
});

test('waits ask for the returned job, last a while and stay short', async () => {
  const fallback = await load('pi-default-timeout');
  const change = (caseId: string, edit: (event: HarnessEvent, index: number) => Partial<HarnessEvent>) =>
    fallback.map((row) =>
      row.caseId === caseId
        ? {
            ...row,
            evidence: {
              ...row.evidence,
              events: row.evidence.events
                .map((event, index) => ({ ...event, ...edit(event, index) }))
                .sort((left, right) => left.atMs - right.atMs),
            },
          }
        : row,
    );
  const other = decide(change('pi-job-hold-90', ({ kind }) => (kind === 'wait-called' ? { jobId: 'job-2' } : {})));
  assert.equal(other.verdict, 'failed');
  assert.match(other.failures.join(), /a wait for another job/);
  const unnamed = decide(change('pi-job-hold-90', () => ({ jobId: null })));
  assert.match(unnamed.problems.join(), /a job that is not named/);
  const atOnce = decide(
    change('pi-job-hold-90', ({ kind, callId }) =>
      kind === 'wait-answered' && callId === 'call-2' ? { atMs: 3050 } : {},
    ),
  );
  assert.match(atOnce.failures.join(), /a wait did not wait/);
  // The wait that Stop ends had been open for a minute already.
  const endless = decide(
    change('pi-job-stop', ({ kind, atMs }) =>
      ['user-stopped', 'restart-cancelled', 'harness-ended'].includes(kind) ? { atMs: atMs + 40_000 } : {},
    ).map((row) =>
      row.caseId === 'pi-job-stop'
        ? {
            ...row,
            evidence: {
              ...row.evidence,
              events: row.evidence.events.filter(
                ({ kind, callId }) => !kind.startsWith('wait-') || (kind === 'wait-called' && callId === 'call-2'),
              ),
            },
          }
        : row,
    ),
  );
  assert.match(endless.failures.join(), /pi-job-stop #1: a wait took 60 s or more/);
});

test('the tester hears of the deadline within 240 s on either route', async () => {
  const direct = decide(await load('late-deadline-answer'));
  assert.match(JSON.stringify(direct.measures.findings), /pi-direct-deadline #1: the tester heard .* after 240 s/);
  assert.deepEqual(direct.measures.passedRoutes, { pi: ['job'], opencode: ['job'] });
  const late = complete.map((row) =>
    row.caseId === 'pi-job-deadline'
      ? {
          ...row,
          evidence: {
            ...row.evidence,
            events: row.evidence.events.map((event) =>
              event.atMs > 181_000 ? { ...event, atMs: event.atMs + 60_000 } : event,
            ),
          },
        }
      : row,
  );
  assert.match(JSON.stringify(decide(late).measures.findings), /pi-job-deadline #1: the tester heard .* after 240 s/);
});

test('evidence has no place for the identifiers of a harness', () => {
  const [row] = directOnly;
  assert.ok(row);
  const withEvent = (change: object) => ({
    ...row.evidence,
    events: row.evidence.events.map((event) => ({ ...event, ...change })),
  });
  assert.equal(HARNESS_RULES.isEvidence(withEvent({})), true);
  assert.equal(HARNESS_RULES.isEvidence(withEvent({ callId: 'toolu-01abc' })), false);
  assert.equal(HARNESS_RULES.isEvidence(withEvent({ jobId: '7f3a9c' })), false);
});

test('every fault that breaks both routes fails the gate', async () => {
  const survivable = ['pi-default-timeout', 'opencode-retries', 'late-deadline-answer', 'waits-for-another-job'];
  for (const fault of HARNESS_SIMULATION.faults) {
    assert.equal(decide(await load(fault)).verdict, survivable.includes(fault) ? 'passed' : 'failed', fault);
  }
});
