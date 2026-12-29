import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  buildThreadStartParams,
  CODEX_APPROVAL_POLICY,
  CODEX_ISOLATION_ARGS,
  type CodexSessionState,
  describeAccount,
  handleCodexNotification,
  readCodexUsage,
  toCodexModels,
} from '../src/harness/codex.ts';
import { CodexRpc } from '../src/harness/codex-rpc.ts';
import type { HarnessProcess } from '../src/harness/harness-process.ts';

test('Codex accounts map ChatGPT login to caution subscription and block API-billed models', () => {
  assert.deepEqual(describeAccount({ type: 'chatgpt' }), { providerId: 'openai', authMethod: 'oauth' });
  assert.deepEqual(describeAccount({ type: 'apiKey' }), { providerId: 'openai', authMethod: 'api_key' });

  const subModels = toCodexModels(
    [{ id: 'gpt-6-luna', model: 'gpt-6-luna', displayName: 'GPT-6-Luna', inputModalities: ['text', 'image'] }],
    { type: 'chatgpt' },
  );
  assert.equal(subModels.length, 1);
  assert.equal(subModels[0]?.ref, 'codex:openai/gpt-6-luna');
  assert.equal(subModels[0]?.billing, 'subscription');
  assert.equal(subModels[0]?.billingLabel, 'ChatGPT subscription');
  assert.equal(subModels[0]?.vision, true);
  assert.equal(subModels[0]?.policy, 'caution');

  const apiModels = toCodexModels([{ id: 'gpt-6-luna', model: 'gpt-6-luna' }], { type: 'apiKey' });
  assert.equal(apiModels[0]?.billing, 'api');
  assert.equal(apiModels[0]?.policy, 'blocked');
});

test('Codex isolation args and thread/start params lock down tools, approvals, and MCP token', () => {
  assert.ok(CODEX_ISOLATION_ARGS.includes('features.view_image=false'));
  assert.ok(CODEX_ISOLATION_ARGS.includes('features.image_generation=false'));
  assert.ok(CODEX_ISOLATION_ARGS.includes('features.multi_agent_v2=false'));
  assert.ok(CODEX_ISOLATION_ARGS.includes('agents.enabled=false'));
  assert.ok(CODEX_ISOLATION_ARGS.includes('features.hooks=false'));
  assert.ok(CODEX_ISOLATION_ARGS.includes('notify=[]'));
  assert.ok(CODEX_ISOLATION_ARGS.includes('skills.include_instructions=false'));
  assert.ok(!CODEX_ISOLATION_ARGS.some((arg) => arg.includes('mcp_servers.probe')));

  const model = toCodexModels([{ id: 'gpt-6-luna', model: 'gpt-6-luna' }], { type: 'chatgpt' })[0]!;
  const params = buildThreadStartParams(
    '/tmp/work',
    { model, systemPrompt: 'Test prompt', mcpUrl: 'http://127.0.0.1:9999/mcp/tok' },
    ['probe', 'user-mcp'],
  );
  assert.equal(params.modelProvider, 'openai');
  assert.equal(params.approvalsReviewer, 'user');
  assert.deepEqual(params.approvalPolicy, CODEX_APPROVAL_POLICY);
  assert.deepEqual(params.environments, []);
  assert.equal(params.sandbox, 'read-only');
  assert.equal(params.ephemeral, true);
  assert.deepEqual(params.config.mcp_servers, {
    'user-mcp': { enabled: false },
    probe: { url: 'http://127.0.0.1:9999/mcp/tok', bearer_token_env_var: 'PROBE_TOK', enabled: true },
  });
});

test('CodexRpc approves only probe MCP elicitations (including id 0) and denies all other server requests', () => {
  const stdout = new PassThrough();
  const stdin = new PassThrough();
  const written: any[] = [];
  stdin.on('data', (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      if (line.trim()) written.push(JSON.parse(line));
    }
  });
  const lifetime = new AbortController();
  const fakeProcess = {
    child: Object.assign(new EventEmitter(), { stdout, stdin }),
    running: lifetime.signal,
    starting: lifetime.signal,
    stop: async () => {},
  } as unknown as HarnessProcess;

  const rpc = new CodexRpc(fakeProcess, () => {});
  assert.ok(rpc);
  stdout.write(
    JSON.stringify({ id: 0, method: 'mcpServer/elicitation/request', params: { serverName: 'probe' } }) + '\n',
  );
  stdout.write(
    JSON.stringify({ id: 1, method: 'mcpServer/elicitation/request', params: { serverName: 'other' } }) + '\n',
  );
  stdout.write(JSON.stringify({ id: 2, method: 'item/commandExecution/requestApproval', params: {} }) + '\n');
  stdout.write(JSON.stringify({ id: 3, method: 'item/fileChange/requestApproval', params: {} }) + '\n');

  assert.deepEqual(written, [
    { id: 0, result: { action: 'accept' } },
    { id: 1, error: { code: -32601, message: 'Probe denies client requests' } },
    { id: 2, error: { code: -32601, message: 'Probe denies client requests' } },
    { id: 3, error: { code: -32601, message: 'Probe denies client requests' } },
  ]);
});

test('Codex usage subtracts cached input and routes rate limits and turn notifications', () => {
  assert.deepEqual(readCodexUsage({ inputTokens: 6030, cachedInputTokens: 3712, outputTokens: 5 }), {
    inputTokens: 2318,
    outputTokens: 5,
    cacheReadTokens: 3712,
    costUsd: 0,
  });

  const heard: string[] = [];
  const state: CodexSessionState = {
    threadId: 'thread-1',
    completedTurns: new Set(),
    abortedTurns: new Set(['turn-2b']),
    isAborting: false,
    onInterrupted: () => heard.push('interrupted'),
  };
  const listeners = {
    state,
    onUsage: (usage: { inputTokens: number; cacheReadTokens: number }) =>
      heard.push(`usage ${usage.inputTokens}+${usage.cacheReadTokens}`),
    onIdle: () => heard.push('idle'),
    onFailure: (reason: string) => heard.push('failure ' + reason),
    onThrottled: () => heard.push('throttled'),
  };

  handleCodexNotification('turn/started', { threadId: 'thread-1', turn: { id: 'turn-1' } }, listeners);
  assert.equal(state.activeTurnId, 'turn-1');
  handleCodexNotification(
    'error',
    {
      threadId: 'thread-1',
      willRetry: true,
      error: { message: 'Reconnecting 1/3', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 429 } } },
    },
    listeners,
  );
  handleCodexNotification(
    'error',
    { threadId: 'thread-1', willRetry: true, error: { message: 'Slow down', codexErrorInfo: 'rateLimitExceeded' } },
    listeners,
  );
  handleCodexNotification(
    'thread/tokenUsage/updated',
    { threadId: 'thread-1', tokenUsage: { total: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 10 } } },
    listeners,
  );
  handleCodexNotification(
    'turn/completed',
    { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } },
    listeners,
  );
  state.isAborting = true;
  handleCodexNotification(
    'turn/completed',
    { threadId: 'thread-1', turn: { id: 'turn-2', status: 'interrupted' } },
    listeners,
  );
  state.isAborting = false;
  // Late interrupt arriving after isAborting reset is still recognised by abortedTurns.
  handleCodexNotification(
    'turn/completed',
    { threadId: 'thread-1', turn: { id: 'turn-2b', status: 'interrupted' } },
    listeners,
  );
  handleCodexNotification(
    'turn/completed',
    { threadId: 'thread-1', turn: { id: 'turn-3', status: 'interrupted' } },
    listeners,
  );
  handleCodexNotification(
    'turn/completed',
    { threadId: 'thread-1', turn: { id: 'turn-4', status: 'failed', error: { message: 'Usage limit reached' } } },
    listeners,
  );
  // Notifications for another thread are ignored.
  handleCodexNotification(
    'turn/completed',
    { threadId: 'thread-2', turn: { id: 'turn-5', status: 'completed' } },
    listeners,
  );

  assert.deepEqual(heard, [
    'throttled',
    'throttled',
    'usage 60+40',
    'idle',
    'interrupted',
    'interrupted',
    'failure Codex turn interrupted',
    'failure Usage limit reached',
  ]);
});
