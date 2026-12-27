import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSessionEvent, readUsage } from '../src/harness/opencode.ts';

test('OpenCode usage counts reasoning as output', () => {
  const tokens = { input: 100, output: 30, reasoning: 70, cache: { read: 900, write: 0 } };
  assert.deepEqual(readUsage({ cost: 0.5, tokens }), {
    inputTokens: 100,
    outputTokens: 100,
    cacheReadTokens: 900,
    costUsd: 0.5,
  });
});

test('OpenCode usage without a reasoning count is not NaN', () => {
  const tokens = { input: 1, output: 2, cache: { read: 3, write: 0 } };
  assert.equal(readUsage({ cost: 0, tokens }).outputTokens, 2);
});

test('a refusal because of the rate limit is told apart from other repeated requests', () => {
  const waits: number[] = [];
  const ignore = () => {};
  const listeners = {
    onUsage: ignore,
    onIdle: ignore,
    onFailure: ignore,
    onInterrupted: ignore,
    onThrottled: (waitMs: number) => waits.push(waitMs),
  };
  const retry = (type: string, at: number) =>
    handleSessionEvent('session.retry.scheduled', { at, error: { type } }, listeners);
  retry('provider.rate-limit', Date.now() + 5000);
  retry('provider.rate-limit', Date.now() - 5000);
  retry('provider.overloaded', Date.now() + 5000);
  assert.equal(waits.length, 2);
  assert.ok(waits[0]! > 4000 && waits[0]! <= 5000);
  assert.equal(waits[1], 0);
});
