import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProbeEvent, StartedAction, Tester } from '@probe/contract';
import { describeActivity, restingPoint } from '../../src/lib/live-activity.ts';
import { applyMessage, emptyData } from '../../src/state/data.ts';

const tester = { status: 'running', clockMs: 20_000, clockAt: 0, now: 'click Next' } as Tester;
const step = { k: 4, t: 18_000 } as ProbeEvent;
const action: StartedAction = {
  testerId: 't1',
  k: 5,
  verb: 'click',
  target: 'Find sailings',
  box: null,
  remark: 'I try a date in the past.',
};

test('an Android run says when it follows written steps or replays its bug, not that it waits for a model', () => {
  const run = { isAndroid: true, isScripted: false };
  const lastStep = { k: 9, t: 0, findingId: null } as ProbeEvent;
  const textOf = (step: ProbeEvent, kind = run, now = 'id/add') =>
    describeActivity({ ...tester, now }, step, undefined, 60_000, kind).text;
  assert.match(textOf(lastStep), /Waiting .* for the model/);
  assert.equal(textOf(lastStep, { ...run, isScripted: true }), 'Going to the next step');
  // The tester goes on after a bug. The replays come last, whatever the last step was.
  assert.match(textOf({ ...lastStep, findingId: 'bug' }), /Waiting .* for the model/);
  assert.equal(textOf(lastStep, run, 'Replaying the Android journey'), 'Replaying the Android journey');
});

test('the activity line goes from the action to thinking, and explains a long wait', () => {
  const describe = (lastStep: ProbeEvent, now = 0) => describeActivity(tester, lastStep, action, now);
  assert.deepEqual(describe(step), { text: 'Clicking Find sailings', isLongWait: false, remark: action.remark });
  const done = { ...step, k: 5 };
  assert.deepEqual(describe(done), { text: 'Thinking', isLongWait: false, remark: action.remark });
  assert.equal(describe(done, 7_999).text, 'Thinking');
  assert.equal(describe(done, 12_500).text, 'Waiting 14 s for the model to answer');
  assert.equal(describe({ ...step, k: 6 }).remark, '', 'an older remark does not explain a newer step');
});

test('a paused or starting tester says so instead', () => {
  const paused = { ...tester, status: 'paused', statusReason: null } as Tester;
  assert.equal(describeActivity(paused, step, action, 60_000).text, 'Waiting for you to resume');
  assert.equal(describeActivity({ ...tester, now: '' }, undefined, undefined, 60_000).text, 'Starting the browser');
});

test('only the latest action of each tester is kept', () => {
  const push = (pushed: StartedAction) => ({ type: 'action', sessionId: 's', action: pushed }) as const;
  const other = { ...action, testerId: 't2' };
  const later = { ...action, k: 6 };
  const state = [push(action), push(other), push(later)].reduce(applyMessage, emptyData());
  assert.deepEqual(state.startedActions, { t1: later, t2: other });
});

test('the pointer rests at the newest target that was really used', () => {
  const box = (x: number) => ({ x, y: 0, w: 0, h: 0 });
  const arrivedAt = { ...action, k: 5, box: box(5) };
  const pointed = (k: number) => ({ k, pointer: { x: k, y: 0 } }) as ProbeEvent;
  const last = (k: number) => ({ k }) as ProbeEvent;
  assert.equal(restingPoint(arrivedAt, pointed(3), last(5))?.x, 5, 'a link leaves no pointer in its step');
  assert.equal(restingPoint(arrivedAt, pointed(3), last(4))?.x, 3, 'stopped before it was over');
  assert.equal(restingPoint(arrivedAt, undefined, last(4)), null);
  assert.equal(restingPoint(arrivedAt, pointed(6), last(7))?.x, 6, 'a quick step that the pointer never reached');
});
