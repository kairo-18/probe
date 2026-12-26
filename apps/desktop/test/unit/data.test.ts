import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Finding, ProbeEvent, ServerMessage, SessionDetail, SessionSummary } from '@probe/contract';
import { type DataState, emptyData, applyMessage, toSessionData, upsert } from '../../src/state/data.ts';

const ev = (k: number, x: Partial<ProbeEvent> = {}) =>
  ({ id: 'e' + k, testerId: 't1', k, t: k * 1000, kind: 'act', ...x }) as ProbeEvent;
const session = (x: Partial<SessionSummary> = {}) =>
  ({ id: 's', testers: [], bugCount: 0, ...x }) as unknown as SessionSummary;
const start = (events: ProbeEvent[] = []): DataState => ({
  ...emptyData(),
  sessions: [session({ ticks: [] })],
  details: {
    s: toSessionData({
      events,
      console: [],
      network: [],
      steers: [],
      findings: [],
      map: { nodes: [] },
    } as unknown as SessionDetail),
  },
});
const push = (event: ProbeEvent): ServerMessage => ({ type: 'event', sessionId: 's', event });

test('events insert in order and replace by id, without touching other lanes', () => {
  let s = start([ev(0), ev(0, { id: 'x0', testerId: 't2' })]);
  const other = s.details.s!.events.t2;
  for (const e of [ev(2), ev(1), ev(2, { detail: 'done' })]) s = applyMessage(s, push(e));
  assert.deepEqual(
    s.details.s!.events.t1!.map((e) => e.k),
    [0, 1, 2],
  );
  assert.equal(s.details.s!.events.t1![2]!.detail, 'done');
  assert.equal(s.details.s!.events.t2, other);
  assert.equal(s.sessions[0]!.ticks!.length, 2, 'a replaced step adds no tick');
});
test('a session push keeps ticks; a finding colours its tick', () => {
  let s = applyMessage(start(), push(ev(3)));
  s = applyMessage(s, { type: 'session', session: session({ bugCount: 1 }) });
  assert.equal(s.sessions[0]!.bugCount, 1);
  assert.equal(s.sessions[0]!.ticks!.length, 1);
  s = applyMessage(s, {
    type: 'finding',
    sessionId: 's',
    isNew: true,
    finding: { id: 'f', testerId: 't1', t: 3000, severity: 'High' } as Finding,
  });
  assert.equal(s.sessions[0]!.ticks![0]!.severity, 'High');
  assert.equal(s.details.s!.findings.length, 1);
});
test('sessions that are not loaded still get ticks, new ones go first, removed ones go', () => {
  let s = { ...start(), details: {} };
  s = applyMessage(s, push(ev(1)));
  assert.equal(s.sessions[0]!.ticks!.length, 1);
  assert.deepEqual(s.details, {});
  s = applyMessage(s, { type: 'session', session: session({ id: 'n' }) });
  assert.deepEqual(
    s.sessions.map((x) => x.id),
    ['n', 's'],
  );
  s = applyMessage(s, { type: 'session.removed', id: 's' });
  assert.deepEqual(
    s.sessions.map((x) => x.id),
    ['n'],
  );
});
test('upsert finds old entries in long lists', () => {
  const long = Array.from({ length: 1000 }, (_, i) => ({ id: 'i' + i, v: 0 }));
  const out = upsert(long, { id: 'i5', v: 1 }, () => 0);
  assert.equal(out.length, 1000);
  assert.equal(out[5]!.v, 1);
});
