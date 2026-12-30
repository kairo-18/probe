import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ModelInfo, Usage } from '@probe/contract';
import { ClaudeRpc } from './claude-rpc.ts';
import type { HarnessSession, SessionOptions } from './harness-adapter.ts';
import { createWorkDir, readHarnessOutput, startHarnessProcess } from './harness-process.ts';
import { classifyBilling, describeModel } from './model-info.ts';

/** Nothing of the user's Claude Code setup loads: no built-in tools, user MCPs, settings, skills or session history. */
export const CLAUDE_ISOLATION_ARGS = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--no-session-persistence',
  '--tools',
  '',
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--disable-slash-commands',
  '--no-chrome',
  '--permission-mode',
  'dontAsk',
  '--permission-prompts',
  'none',
];

export interface ClaudeAuthStatus {
  loggedIn: boolean;
  providerId: string;
  authMethod?: string;
}

export interface ClaudeModelEntry {
  value: string;
  resolvedModel?: string;
  displayName?: string;
}

export async function listClaudeModels(path: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  const workDir = createWorkDir('probe-claude-');
  let auth: ClaudeAuthStatus;
  try {
    auth = await readAuthStatus(path, workDir, signal);
  } catch (error) {
    rmSync(workDir, { recursive: true, force: true });
    throw error;
  }
  if (!auth.loggedIn) {
    rmSync(workDir, { recursive: true, force: true });
    return [];
  }
  const process = startHarnessProcess({ path, args: CLAUDE_ISOLATION_ARGS, workDir, env: {}, signal });
  const rpc = new ClaudeRpc(process, () => {});
  try {
    const initialized = await rpc.request('initialize');
    await process.stop();
    const models = Array.isArray(initialized?.models) ? (initialized.models as ClaudeModelEntry[]) : [];
    return toClaudeModels(models, auth);
  } catch (error) {
    await process.stop();
    throw error;
  }
}

export async function startClaudeSession(path: string, options: SessionOptions): Promise<HarnessSession> {
  const workDir = createWorkDir('probe-claude-');
  const mcpConfigPath = writeMcpConfig(workDir, options);
  const process = startHarnessProcess({
    path,
    args: [...CLAUDE_ISOLATION_ARGS, ...sessionArgs(mcpConfigPath, options)],
    workDir,
    env: {},
    signal: options.signal,
    onExit: (reason) => options.onFailure(reason),
  });
  let isAborting = false;
  let onInterrupted: (() => void) | undefined;
  const handleEvent = createClaudeEventHandler({
    ...options,
    isAborting: () => isAborting,
    onInterrupted: () => onInterrupted?.(),
  });
  const rpc = new ClaudeRpc(process, handleEvent);
  try {
    await rpc.request('initialize');
    rpc.ignoreStartupTimeout();
    await assertStillSubscription(path, workDir, options);
  } catch (error) {
    await process.stop();
    throw error;
  }
  const sendMessage = async (text: string) => rpc.sendUserMessage(text);
  return {
    prompt: sendMessage,
    steer: sendMessage,
    async abort() {
      isAborting = true;
      const interrupted = new Promise<void>((resolve) => {
        onInterrupted = resolve;
      });
      await rpc.request('interrupt').catch(() => {});
      await Promise.race([interrupted, sleep(600)]);
      isAborting = false;
    },
    dispose: process.stop,
  };
}

function sessionArgs(mcpConfigPath: string, { model, systemPrompt }: SessionOptions) {
  return [
    ['--mcp-config', mcpConfigPath],
    ['--allowedTools', 'mcp__probe__*'],
    ['--model', model.modelId],
    ['--effort', 'low'],
    ['--system-prompt', systemPrompt],
  ].flat();
}

function writeMcpConfig(workDir: string, { mcpUrl, mcpToken }: SessionOptions) {
  const file = join(workDir, 'mcp-config.json');
  const config = {
    mcpServers: {
      probe: {
        type: 'http',
        url: mcpUrl,
        headers: { Authorization: 'Bearer ' + mcpToken },
      },
    },
  };
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  return file;
}

export function toClaudeModels(entries: ClaudeModelEntry[], auth: ClaudeAuthStatus): ModelInfo[] {
  const seenIds = new Set<string>();
  const models: ModelInfo[] = [];
  for (const entry of entries) {
    if (entry.value === 'default') continue;
    const modelId = entry.resolvedModel || entry.value;
    if (!modelId || seenIds.has(modelId)) continue;
    seenIds.add(modelId);
    models.push(
      describeModel({
        harness: 'claude-code',
        providerId: auth.providerId,
        modelId,
        label: entry.displayName || modelId,
        vision: true,
        authMethod: auth.authMethod,
      }),
    );
  }
  return models;
}

/** A real signed-out `claude auth status` exits non-zero with valid JSON; other failures are rethrown. */
async function readAuthStatus(path: string, workDir: string, signal?: AbortSignal): Promise<ClaudeAuthStatus> {
  try {
    const output = await readHarnessOutput(path, ['auth', 'status'], { workDir, timeoutMs: 5000, signal });
    return parseAuthStatus(JSON.parse(output));
  } catch (error: any) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    if (stdout) {
      const parsed = tryParseJson(stdout);
      if (parsed && typeof parsed.loggedIn === 'boolean') return parseAuthStatus(parsed);
    }
    throw error;
  }
}

export function parseAuthStatus(status: {
  loggedIn?: boolean;
  authMethod?: string;
  apiProvider?: string;
  subscriptionType?: string;
}): ClaudeAuthStatus {
  if (!status.loggedIn) return { loggedIn: false, providerId: 'anthropic' };
  const providerId = status.apiProvider && status.apiProvider !== 'firstParty' ? status.apiProvider : 'anthropic';
  const authMethod = mapAuthMethod(status.authMethod, status.subscriptionType);
  return { loggedIn: true, providerId, authMethod };
}

function mapAuthMethod(method?: string, subscriptionType?: string) {
  if (method === 'apiKey' || method === 'api_key' || method === 'console') return 'api_key';
  if (method === 'claude.ai' || subscriptionType) return 'oauth';
  return undefined;
}

async function assertStillSubscription(path: string, workDir: string, { model, signal }: SessionOptions) {
  if (model.billing !== 'subscription') return;
  const auth = await readAuthStatus(path, workDir, signal);
  if (!auth.loggedIn || classifyBilling({ ...model, authMethod: auth.authMethod }) !== 'subscription')
    throw Error('Claude Code authentication changed. Refresh models.');
}

type ClaudeEventListeners = Pick<SessionOptions, 'onUsage' | 'onIdle' | 'onFailure' | 'onThrottled'> & {
  isAborting: () => boolean;
  onInterrupted: () => void;
};

interface ClaudeUsage {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  output_tokens?: number;
}

/** Tracks live assistant usage inside a turn, rate limits, tool isolation, and turn results. */
export function createClaudeEventHandler(listeners: ClaudeEventListeners) {
  const completed: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 };
  const turnMessages = new Map<string, Usage>();
  return (event: any) => {
    if (event.type === 'system') return handleSystemEvent(event, listeners);
    if (event.type === 'assistant' && event.message?.usage) {
      const messageId = event.message.id || crypto.randomUUID();
      turnMessages.set(messageId, readClaudeUsage(event.message.usage));
      listeners.onUsage(sumUsage(completed, [...turnMessages.values()]));
      return;
    }
    if (event.type !== 'result') return;
    recordResultUsage(event, completed, turnMessages);
    listeners.onUsage({ ...completed });
    if (isInterruptedResult(event, listeners.isAborting())) listeners.onInterrupted();
    else if (event.is_error || event.subtype !== 'success') listeners.onFailure(formatClaudeError(event));
    else listeners.onIdle();
  };
}

function handleSystemEvent(event: any, listeners: Pick<ClaudeEventListeners, 'onThrottled' | 'onFailure'>) {
  if (event.subtype === 'api_retry' && event.error === 'rate_limit') {
    listeners.onThrottled(Math.max(0, Number(event.retry_delay_ms) || 0));
    return;
  }
  if (event.subtype === 'init' && Array.isArray(event.tools)) {
    const unexpected = event.tools.filter(
      (tool: unknown) => typeof tool === 'string' && !tool.startsWith('mcp__probe__'),
    );
    if (unexpected.length) listeners.onFailure('Claude Code exposed unexpected tools: ' + unexpected.join(', '));
  }
}

function recordResultUsage(event: any, completed: Usage, turnMessages: Map<string, Usage>) {
  if (event.usage) {
    const turnUsage = readClaudeUsage(event.usage);
    completed.inputTokens += turnUsage.inputTokens;
    completed.outputTokens += turnUsage.outputTokens;
    completed.cacheReadTokens += turnUsage.cacheReadTokens;
  }
  if (typeof event.total_cost_usd === 'number') completed.costUsd = event.total_cost_usd;
  turnMessages.clear();
}

function isInterruptedResult(event: any, isAborting: boolean) {
  const reason = typeof event.terminal_reason === 'string' ? event.terminal_reason : '';
  return isAborting || reason.startsWith('aborted') || event.subtype === 'interrupted';
}

export function readClaudeUsage(usage: ClaudeUsage): Usage {
  return {
    inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    outputTokens: usage.output_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    costUsd: 0,
  };
}

function sumUsage(base: Usage, items: Usage[]): Usage {
  let { inputTokens, outputTokens, cacheReadTokens, costUsd } = base;
  for (const item of items) {
    inputTokens += item.inputTokens;
    outputTokens += item.outputTokens;
    cacheReadTokens += item.cacheReadTokens;
  }
  return { inputTokens, outputTokens, cacheReadTokens, costUsd };
}

function formatClaudeError(event: { errors?: string[]; result?: unknown; subtype?: string }) {
  if (Array.isArray(event.errors) && event.errors.length) return event.errors.join('; ');
  if (typeof event.result === 'string' && event.result.trim()) return event.result;
  return 'Claude Code failed (' + (event.subtype || 'unknown') + ')';
}

function tryParseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
