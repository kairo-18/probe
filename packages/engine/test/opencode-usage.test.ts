import test from 'node:test';
import assert from 'node:assert/strict';
import { readUsage } from '../src/harness/opencode.ts';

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
