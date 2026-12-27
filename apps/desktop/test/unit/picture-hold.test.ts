import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StartedAction } from '@probe/contract';
import { PICTURE_HOLD_MS } from '../../src/lib/live-activity.ts';
import { PictureHold } from '../../src/lib/picture-hold.ts';

const click = { box: { x: 1, y: 1, w: 10, h: 10 } } as StartedAction;

test('the picture waits only for a pointer that travels', () => {
  const hold = new PictureHold(() => {});
  hold.follow({ ...click, box: null }, false);
  assert.equal(hold.isHolding, false, 'a key press has no target');
  hold.follow(click, true);
  assert.equal(hold.isHolding, false, 'with reduced motion the pointer jumps');
  hold.follow(click, false);
  assert.equal(hold.isHolding, true);
  hold.cancel();
  assert.equal(hold.isHolding, false);
});

test('quick actions do not keep the picture back longer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let releases = 0;
  const hold = new PictureHold(() => releases++);
  for (let passedMs = 0; passedMs < 3000; passedMs += 150) {
    hold.follow(click, false);
    t.mock.timers.tick(150);
  }
  assert.equal(releases, 3000 / PICTURE_HOLD_MS);
});
