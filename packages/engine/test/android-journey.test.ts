import assert from 'node:assert/strict';
import test from 'node:test';
import type { AndroidAction, AndroidJourney } from '@probe/contract';
import type { AndroidDevice, AndroidNode, AndroidScreen } from '../src/android/device.ts';
import { NOT_ON_SCREEN } from '../src/android/journey/find-control.ts';
import { AndroidRunner } from '../src/android/journey/run.ts';
import type { Clock } from '../src/android/journey/settle.ts';
import { ChangedByItself, NoVisibleEffect } from '../src/android/journey/unsettled.ts';

const ADD: AndroidAction = { kind: 'tap', target: 'add' };
const TWO_ADDS: AndroidJourney = { actions: [ADD, ADD], check: { target: 'items', expected: 'Items: 2' } };
const ONE_ADD: AndroidJourney = { actions: [ADD], check: { target: 'items', expected: 'Items: 1' } };

function control(id: string, text: string, more: Partial<AndroidNode> = {}): AndroidNode {
  const box = { x: 0, y: 0, w: 100, h: 40 };
  return { id: `com.shop:id/${id}`, text, description: '', box, enabled: true, clickable: false, ...more };
}

/** A phone in fake time. An app describes its screen and schedules its changes. */
class FakePhone implements AndroidDevice {
  build = { packageName: 'com.shop', digest: '', signer: '' };
  nodes: AndroidNode[] = [];
  elapsedMs = 0;
  readonly performed: AndroidAction[] = [];
  resets = 0;
  onLaunch = () => {};
  onAct: (action: AndroidAction) => void = () => {};
  private pending: { at: number; change: () => void }[] = [];

  readonly clock: Clock = {
    now: () => this.elapsedMs,
    sleep: async (ms) => this.pass(ms),
  };

  after(ms: number, change: () => void) {
    this.pending.push({ at: this.elapsedMs + ms, change });
  }

  set(id: string, text: string) {
    this.nodes = this.nodes.map((node) => (node.id === `com.shop:id/${id}` ? { ...node, text } : node));
  }

  pass(ms: number) {
    this.elapsedMs += ms;
    const due = this.pending.filter(({ at }) => at <= this.elapsedMs).toSorted((one, two) => one.at - two.at);
    this.pending = this.pending.filter(({ at }) => at > this.elapsedMs);
    for (const { change } of due) change();
  }

  async reset() {
    this.resets++;
    this.pending = [];
    this.onLaunch();
    return this.read();
  }

  async read(): Promise<AndroidScreen> {
    this.pass(50);
    return { nodes: this.nodes };
  }

  async act(action: AndroidAction) {
    this.performed.push(action);
    this.onAct(action);
  }

  async close() {}
}

/** Shows an optimistic value at once and the saved one 1.5 s later. "Saved" is left over from the previous save. */
function cart(addedPerTap: number) {
  const phone = new FakePhone();
  let [shown, saved] = [0, 0];
  phone.onLaunch = () => {
    [shown, saved] = [0, 0];
    phone.nodes = [control('items', 'Items: 0'), control('add', 'Add', { clickable: true }), control('status', '')];
  };
  phone.onAct = () => {
    phone.set('items', `Items: ${++shown}`);
    phone.after(1500, () => {
      saved += addedPerTap;
      shown = Math.max(shown, saved);
      phone.set('items', `Items: ${shown}`);
      phone.set('status', 'Saved');
    });
  };
  return phone;
}

function runnerFor(phone: FakePhone, signal = new AbortController().signal, checkpoint = async () => {}) {
  return new AndroidRunner(phone, signal, checkpoint, phone.clock);
}

test('two delayed adds reproduce on the broken build and are absent on the fixed one', async () => {
  const broken = await runnerFor(cart(2)).replay(TWO_ADDS, 'Items: 4', 3);
  assert.deepEqual(broken, { reproduced: 3, completed: 3, note: null });
  const phone = cart(1);
  assert.deepEqual(await runnerFor(phone).replay(TWO_ADDS, 'Items: 4', 3), { reproduced: 0, completed: 3, note: null });
  assert.equal(phone.resets, 3);
});

test('exploring keeps the settled screen, and the check reads its final value', async () => {
  const runner = runnerFor(cart(2));
  assert.throws(() => runner.check(ONE_ADD.check), /Reset it first/);
  await runner.reset();
  const screen = await runner.act({ kind: 'tap', target: 'com.shop:id/add' });
  assert.equal(screen.nodes[0]?.text, 'Items: 2');
  assert.deepEqual(runner.check(ONE_ADD.check), {
    actual: 'Items: 2',
    matches: false,
    box: { x: 0, y: 0, w: 100, h: 40 },
  });
});

test('a lost tap is inconclusive and leaves nothing to check', async () => {
  const phone = cart(1);
  phone.onAct = () => {};
  const runner = runnerFor(phone);
  const outcome = await runner.replay(ONE_ADD, 'Items: 2', 2);
  assert.equal(outcome.completed, 0);
  assert.match(outcome.note!, /no visible effect/);
  assert.throws(() => runner.check(ONE_ADD.check), /Reset it first/);
  await assert.rejects(runner.act(ADD), /Reset it first/);
});

test('a flash that ends on the old screen is no effect', async () => {
  const phone = cart(1);
  phone.onAct = () => {
    phone.set('items', 'Items: 1');
    phone.after(500, () => phone.set('items', 'Items: 0'));
  };
  const outcome = await runnerFor(phone).replay(ONE_ADD, 'Items: 2', 1);
  assert.match(outcome.note!, /no lasting visible effect.*For a moment/);
});

test('a lost first tap beside an unrelated change does not clear the bug', async () => {
  const phone = cart(2);
  const add = phone.onAct;
  let isFirst = true;
  phone.onAct = (action) => {
    if (isFirst) phone.set('status', 'Sale ends soon');
    else add(action);
    isFirst = false;
  };
  // One working tap of the broken build shows exactly what two taps should.
  const outcome = await runnerFor(phone).replay(TWO_ADDS, 'Items: 4', 1);
  assert.deepEqual([outcome.reproduced, outcome.completed], [0, 0]);
  assert.match(outcome.note!, /may have been lost/);
});

test('a last action that leaves the checked text alone proves nothing', async () => {
  const phone = cart(1);
  phone.onAct = () => phone.set('status', 'Offline');
  const journey = { actions: [ADD], check: { target: 'items', expected: 'Items: 0' } };
  const outcome = await runnerFor(phone).replay(journey, 'Items: 1', 1);
  assert.equal(outcome.completed, 0);
  assert.match(outcome.note!, /did not change the checked text/);
});

test('a different unexpected text or a missing control is not a fix', async () => {
  const wrongAgain = await runnerFor(cart(3)).replay(ONE_ADD, 'Items: 2', 1);
  assert.equal(wrongAgain.completed, 0);
  assert.match(wrongAgain.note!, /neither the reported one nor the expected one/);

  const phone = cart(1);
  phone.onAct = () => (phone.nodes = [control('error', 'No connection')]);
  const missing = await runnerFor(phone).replay(ONE_ADD, 'Items: 2', 1);
  assert.equal(missing.completed, 0);
  assert.match(missing.note!, /No visible control/);
});

test('a correction after the horizon stops a clearance', async () => {
  const phone = cart(1);
  phone.onAct = () => {
    phone.set('items', 'Items: 1');
    phone.after(8000, () => phone.set('items', 'Items: 2'));
  };
  const outcome = await runnerFor(phone).replay(ONE_ADD, 'Items: 2', 1);
  assert.equal(outcome.completed, 0);
  assert.match(outcome.note!, /changed again/);
});

test('a late change is not credited to the next action', async () => {
  const phone = cart(1);
  const runner = runnerFor(phone);
  await runner.reset();
  await runner.act(ADD);
  phone.set('status', 'Synced');
  await assert.rejects(runner.act(ADD), /changed by itself/);
  assert.equal(phone.performed.length, 1);
});

test('a screen that never stops changing gives no answer', async () => {
  const phone = cart(1);
  let ticks = 0;
  const tick = () => {
    phone.set('items', `Items: ${++ticks}`);
    phone.after(300, tick);
  };
  phone.onAct = tick;
  assert.match((await runnerFor(phone).replay(ONE_ADD, 'Items: 2', 1)).note!, /kept changing/);

  const launch = phone.onLaunch;
  phone.onLaunch = () => {
    launch();
    tick();
  };
  await assert.rejects(runnerFor(phone).reset(), /within 60 s/);
});

test('a splash screen is waited out, up to a limit', async () => {
  const phone = cart(1);
  const launch = phone.onLaunch;
  const splashFor = (ms: number) => () => {
    phone.nodes = [control('logo', 'Shop')];
    phone.after(ms, launch);
  };
  phone.onLaunch = splashFor(5000);
  assert.equal((await runnerFor(phone).reset()).nodes.length, 3);
  phone.onLaunch = splashFor(70_000);
  await assert.rejects(runnerFor(phone).reset(), /within 60 s/);
});

test('a control is found by an exact unique name only, and must be enabled', async () => {
  const phone = cart(1);
  const launch = phone.onLaunch;
  phone.onLaunch = () => {
    launch();
    phone.nodes.push(
      control('first', 'Edit', { clickable: true }),
      control('second', 'Edit', { clickable: true }),
      control('pay', 'Pay', { enabled: false }),
      control('ghost', 'Ghost', { box: { x: 0, y: 0, w: 0, h: 0 } }),
      control('menu', '', { description: 'Open menu', clickable: true }),
    );
  };
  const runner = runnerFor(phone);
  await runner.reset();
  const refused = { Edit: /2 controls/, edit: /No visible/, Ad: /No visible/, ghost: /No visible/, pay: /disabled/ };
  for (const [target, reason] of Object.entries(refused))
    await assert.rejects(runner.act({ kind: 'tap', target }), reason);
  assert.throws(() => runner.check({ target: 'menu', expected: 'Menu' }), /visible text/);
  assert.equal(phone.performed.length, 0);
  // A refusal before anything was sent leaves the app usable.
  await runner.act({ kind: 'tap', target: 'Open menu' });
  assert.equal(phone.performed.length, 1);
});

test('a text that should be there reproduces while it is missing, and clears once it shows', async () => {
  const todo = (keepsTitle: boolean) => {
    const phone = new FakePhone();
    phone.onLaunch = () => {
      phone.nodes = [control('field', 'Title', { clickable: true }), control('save', 'Save', { clickable: true })];
    };
    phone.onAct = (action) => {
      if (action.kind === 'type') phone.set('field', action.text);
      else
        phone.nodes = [
          control('done', 'Saved'),
          ...(keepsTitle ? [control('row', 'Milk'), control('row', 'Milk')] : []),
        ];
    };
    return phone;
  };
  const journey: AndroidJourney = {
    actions: [
      { kind: 'type', target: 'field', text: 'Milk' },
      { kind: 'tap', target: 'save' },
    ],
    check: { target: 'Milk', expected: 'Milk' },
  };
  const broken = await runnerFor(todo(false)).replay(journey, NOT_ON_SCREEN, 2);
  assert.deepEqual(broken, { reproduced: 2, completed: 2, note: null });
  // The text is also in the field before the last step, so saving cannot be shown to have brought it.
  const unclear = await runnerFor(todo(true)).replay(journey, NOT_ON_SCREEN, 1);
  assert.equal(unclear.completed, 0);
  const fixed = await runnerFor(todo(true)).replay(
    { ...journey, check: { target: 'Saved', expected: 'Saved' } },
    NOT_ON_SCREEN,
    1,
  );
  assert.deepEqual(fixed, { reproduced: 0, completed: 1, note: null });
});

test('exploring can go on after an action without effect, or a change by itself', async () => {
  const phone = cart(1);
  const runner = runnerFor(phone);
  await runner.reset();
  const act = phone.onAct;
  phone.onAct = () => {};
  await assert.rejects(runner.act(ADD), NoVisibleEffect);
  assert.equal(runner.isSettled, false);
  await runner.acceptCurrentScreen();
  phone.set('status', 'Offline');
  await assert.rejects(runner.act(ADD), ChangedByItself);
  await runner.acceptCurrentScreen();
  phone.onAct = act;
  await runner.act(ADD);
  assert.ok(runner.check(ONE_ADD.check).matches);
});

test('a result that is still on its way does not reproduce a bug', async () => {
  const phone = cart(1);
  phone.onLaunch = () => {
    phone.nodes = [control('open', 'Open', { clickable: true })];
  };
  phone.onAct = () => {
    phone.nodes = [control('state', 'Loading')];
    phone.after(8000, () => phone.set('state', 'Done'));
  };
  const actions: AndroidAction[] = [{ kind: 'tap', target: 'open' }];
  const missing = await runnerFor(phone).replay(
    { actions, check: { target: 'Done', expected: 'Done' } },
    NOT_ON_SCREEN,
    1,
  );
  assert.equal(missing.completed, 0);
  assert.match(missing.note!, /changed again/);
  const early = await runnerFor(phone).replay({ actions, check: { target: 'state', expected: 'Done' } }, 'Loading', 1);
  assert.equal(early.completed, 0);
});

test('another change after the reported text does not get in the way of reproducing it', async () => {
  const phone = cart(2);
  const act = phone.onAct;
  phone.onAct = (action) => {
    act(action);
    phone.after(9000, () => phone.set('status', 'Synced'));
  };
  assert.deepEqual(await runnerFor(phone).replay(ONE_ADD, 'Items: 2', 1), { reproduced: 1, completed: 1, note: null });
});

test('a resource id is not a text on the screen', async () => {
  const phone = cart(1);
  phone.onAct = () => {
    phone.nodes = [control('done', 'Failed'), control('menu', '', { description: 'Open menu' })];
  };
  const runner = runnerFor(phone);
  await runner.reset();
  await runner.act(ADD);
  assert.equal(runner.check({ target: 'done', expected: 'done' }).matches, false);
  assert.equal(runner.check({ target: 'Open menu', expected: 'Open menu' }).matches, true);
});

test('an app that is gone before an action leaves an unknown state', async () => {
  const phone = cart(1);
  const runner = runnerFor(phone);
  await runner.reset();
  phone.read = async () => {
    throw new Error('The app closed or crashed');
  };
  await assert.rejects(runner.act(ADD), /closed or crashed/);
  assert.equal(runner.isSettled, false);
  assert.equal(phone.performed.length, 0);
});

/** Row 20 shows after a swipe, unless swipes are dead. */
function list(isSwipeDead: boolean) {
  const phone = new FakePhone();
  phone.onLaunch = () => {
    phone.nodes = [control('open', 'Open list', { clickable: true })];
  };
  phone.onAct = (action) => {
    if (action.kind === 'tap') phone.nodes = [control('row', 'Row 1')];
    else if (!isSwipeDead) phone.nodes = [control('row', 'Row 20')];
  };
  return phone;
}

test('a swipe without effect stays in the journey, so a build where it works is told apart', async () => {
  const journey: AndroidJourney = {
    actions: [
      { kind: 'tap', target: 'open' },
      { kind: 'swipe', direction: 'up' },
    ],
    check: { target: 'Row 20', expected: 'Row 20' },
  };
  const replay = (isSwipeDead: boolean) => runnerFor(list(isSwipeDead)).replay(journey, NOT_ON_SCREEN, 2);
  assert.deepEqual(await replay(true), { reproduced: 2, completed: 2, note: null });
  assert.deepEqual(await replay(false), { reproduced: 0, completed: 2, note: null });
});

test('stopping ends a replay without a result, even while the device hangs', async () => {
  const phone = cart(1);
  const run = new AbortController();
  phone.act = () => {
    setImmediate(() => run.abort(new Error('Stopped by the user')));
    return new Promise(() => {});
  };
  await assert.rejects(runnerFor(phone, run.signal).replay(ONE_ADD, 'Items: 2', 3), /Stopped by the user/);
  assert.equal(phone.resets, 1);
});

test('the checkpoint is passed before every action, and its failure is not an attempt', async () => {
  const phone = cart(1);
  const performedAt: number[] = [];
  await runnerFor(phone, undefined, async () => void performedAt.push(phone.performed.length)).replay(
    TWO_ADDS,
    'Items: 4',
    1,
  );
  assert.deepEqual(performedAt, [0, 0, 1]);
  const failing = runnerFor(phone, undefined, () => Promise.reject(new Error('Run ended')));
  await assert.rejects(failing.replay(TWO_ADDS, 'Items: 4', 3), /Run ended/);
});

test('a replay cannot be mixed with another action', async () => {
  const phone = cart(1);
  const runner = runnerFor(phone);
  const replaying = runner.replay(ONE_ADD, 'Items: 2', 1);
  await assert.rejects(runner.act(ADD), /still running/);
  assert.equal((await replaying).completed, 1);
});

test('a journey that cannot prove anything is refused', async () => {
  const runner = runnerFor(cart(1));
  await assert.rejects(runner.replay({ ...ONE_ADD, actions: [] }, 'Items: 2', 1), /without any action/);
  await assert.rejects(runner.replay(ONE_ADD, 'Items: 1', 1), /differs from the expected/);
  await assert.rejects(runner.replay(ONE_ADD, 'Items: 2', 0), /at least one attempt/);
});
