import assert from 'node:assert/strict';
import test from 'node:test';
import type { LaunchInput } from '@probe/contract';
import { apkError } from '../../src/lib/android.ts';
import { appPathOf } from '../../src/lib/format.ts';
import { planCommand } from '../../src/lib/plan.ts';
import { fitPage } from '../../src/lib/stage.ts';
import { player, seek } from '../../src/state/player.ts';

test('planCommand shell-quotes target and modelRef and supports desktop targets', () => {
  const input: LaunchInput = {
    target: { mode: 'url', url: 'http://localhost:3000/?a=1&b=2' },
    instructions: 'Test',
    strategies: ['exploratory'],
    viewports: ['desktop'],
    modelRef: 'opencode:foo/bar;id',
    testers: 1,
    budgetUsd: 5,
    maxTokens: null,
    maxMinutes: 15,
  };
  const webCmd = planCommand(input, "http://localhost:3000/?a='1'&b=$(id)", input.modelRef);
  assert.match(webCmd, /probe run 'http:\/\/localhost:3000\/\?a='\\''1'\\''&b=\$\(id\)'/);
  assert.match(webCmd, /--model 'opencode:foo\/bar;id'/);

  const desktopCmd = planCommand(input, '/Applications/My App.app', input.modelRef, true);
  assert.match(desktopCmd, /probe run --electron '\/Applications\/My App\.app'/);
});

test('seek sanitizes NaN and Infinity, fitPage guards zero sizes, appPathOf handles raw %, apkError allows .APK', () => {
  seek(Number.NaN);
  assert.equal(player.get().positionMs, 0);
  seek(Number.POSITIVE_INFINITY);
  assert.equal(player.get().positionMs, 0);
  seek(-50);
  assert.equal(player.get().positionMs, 0);

  assert.deepEqual(fitPage({ w: 800, h: 600 }, { w: 0, h: 0 }), { scale: 0, left: 0, top: 0 });
  assert.equal(appPathOf('electron:///Users/me/100%App.app'), '/Users/me/100%App.app');
  assert.equal(apkError('/Users/me/app-debug.APK'), '');
});
