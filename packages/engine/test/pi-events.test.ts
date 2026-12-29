import assert from 'node:assert/strict';
import test from 'node:test';
import { createEventHandler } from '../src/harness/pi.ts';

function record() {
  const heard: string[] = [];
  const handle = createEventHandler({
    onIdle: () => heard.push('idle'),
    onUsage: (usage) => heard.push('usage ' + usage.inputTokens),
    onFailure: (reason) => heard.push('failure ' + reason),
  });
  const answer = (stopReason: string, errorMessage?: string) =>
    handle({ type: 'message_end', message: { role: 'assistant', stopReason, errorMessage, usage: { input: 1 } } });
  return { heard, handle, answer };
}

test('an error that PI recovers from does not end the tester', () => {
  const { heard, handle, answer } = record();
  answer('error', 'WebSocket error');
  handle({ type: 'auto_retry_start' });
  answer('toolUse');
  handle({ type: 'agent_settled' });
  assert.deepEqual(heard, ['usage 1', 'usage 2', 'idle']);
});

test('an error that is still there when PI gives up ends the tester with its reason', () => {
  const { heard, handle, answer } = record();
  answer('error', 'Usage limit reached');
  handle({ type: 'agent_settled' });
  assert.deepEqual(heard, ['usage 1', 'failure Usage limit reached']);
});
