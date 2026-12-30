import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLAUDE_ISOLATION_ARGS,
  createClaudeEventHandler,
  parseAuthStatus,
  readClaudeUsage,
  toClaudeModels,
} from '../src/harness/claude-code.ts';

test('Claude Code auth status maps subscription and API key logins, preferring explicit API key over subscriptionType', () => {
  assert.deepEqual(
    parseAuthStatus({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'pro' }),
    { loggedIn: true, providerId: 'anthropic', authMethod: 'oauth' },
  );
  assert.deepEqual(
    parseAuthStatus({ loggedIn: true, authMethod: 'apiKey', apiProvider: 'firstParty', subscriptionType: 'pro' }),
    { loggedIn: true, providerId: 'anthropic', authMethod: 'api_key' },
  );
  assert.deepEqual(parseAuthStatus({ loggedIn: false }), { loggedIn: false, providerId: 'anthropic' });
});

test('Claude Code subscription models show caution, skip default duplicate, and block API-billed models', () => {
  const subAuth = parseAuthStatus({
    loggedIn: true,
    authMethod: 'claude.ai',
    apiProvider: 'firstParty',
    subscriptionType: 'pro',
  });
  const models = toClaudeModels(
    [
      { value: 'default', resolvedModel: 'claude-opus-5-6', displayName: 'Default (recommended)' },
      { value: 'opus', resolvedModel: 'claude-opus-5-6', displayName: 'Opus 5.6' },
      { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6', displayName: 'Sonnet 5.6' },
    ],
    subAuth,
  );
  assert.equal(models.length, 2);
  assert.equal(models[0]?.ref, 'claude-code:anthropic/claude-opus-5-6');
  assert.equal(models[0]?.billing, 'subscription');
  assert.equal(models[0]?.billingLabel, 'Claude subscription');
  assert.equal(models[0]?.policy, 'caution');

  const apiAuth = parseAuthStatus({ loggedIn: true, authMethod: 'apiKey', apiProvider: 'firstParty' });
  const apiModels = toClaudeModels([{ value: 'sonnet', resolvedModel: 'claude-sonnet-5-6' }], apiAuth);
  assert.equal(apiModels[0]?.billing, 'api');
  assert.equal(apiModels[0]?.policy, 'blocked');
});

test('Claude Code event handler tracks usage, rate limits, late interrupts, and unexpected tools', () => {
  assert.deepEqual(
    readClaudeUsage({
      input_tokens: 10,
      cache_creation_input_tokens: 200,
      cache_read_input_tokens: 500,
      output_tokens: 40,
    }),
    { inputTokens: 210, outputTokens: 40, cacheReadTokens: 500, costUsd: 0 },
  );

  const heard: string[] = [];
  let aborting = false;
  const handle = createClaudeEventHandler({
    onUsage: (usage) => heard.push(`usage ${usage.inputTokens}/${usage.outputTokens}/${usage.costUsd}`),
    onIdle: () => heard.push('idle'),
    onFailure: (reason) => heard.push('failure ' + reason),
    onThrottled: (waitMs) => heard.push('throttled ' + waitMs),
    isAborting: () => aborting,
    onInterrupted: () => heard.push('interrupted'),
  });

  handle({ type: 'system', subtype: 'init', tools: ['mcp__probe__open', 'mcp__probe__finish'] });
  handle({ type: 'system', subtype: 'api_retry', error: 'rate_limit', retry_delay_ms: 2500 });
  handle({
    type: 'assistant',
    message: { id: 'msg-1', usage: { input_tokens: 5, cache_creation_input_tokens: 10, output_tokens: 2 } },
  });
  handle({
    type: 'result',
    subtype: 'success',
    is_error: false,
    usage: { input_tokens: 5, cache_creation_input_tokens: 10, output_tokens: 2 },
    total_cost_usd: 0.01,
  });
  // Late interrupt arriving after isAborting already reset is still recognised by terminal_reason.
  aborting = false;
  handle({
    type: 'result',
    subtype: 'error_during_execution',
    terminal_reason: 'aborted_streaming',
    is_error: true,
    usage: { input_tokens: 3, output_tokens: 1 },
    total_cost_usd: 0.02,
  });
  handle({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    errors: ["You've hit your session limit"],
  });
  handle({ type: 'system', subtype: 'init', tools: ['mcp__probe__open', 'Bash'] });

  assert.deepEqual(heard, [
    'throttled 2500',
    'usage 15/2/0',
    'usage 15/2/0.01',
    'idle',
    'usage 18/3/0.02',
    'interrupted',
    'usage 18/3/0.02',
    "failure You've hit your session limit",
    'failure Claude Code exposed unexpected tools: Bash',
  ]);
});

test('Claude Code isolation args strip built-in tools, user settings, skills, and MCP configs', () => {
  assert.ok(CLAUDE_ISOLATION_ARGS.includes('--strict-mcp-config'));
  assert.ok(CLAUDE_ISOLATION_ARGS.includes('--no-session-persistence'));
  assert.ok(CLAUDE_ISOLATION_ARGS.includes('--disable-slash-commands'));
  const toolsIndex = CLAUDE_ISOLATION_ARGS.indexOf('--tools');
  assert.equal(CLAUDE_ISOLATION_ARGS[toolsIndex + 1], '');
});
