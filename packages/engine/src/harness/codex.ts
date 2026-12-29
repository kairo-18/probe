import { setTimeout as sleep } from 'node:timers/promises';
import type { ModelInfo, Usage } from '@probe/contract';
import { CodexRpc } from './codex-rpc.ts';
import type { HarnessSession, SessionOptions } from './harness-adapter.ts';
import { createWorkDir, startHarnessProcess } from './harness-process.ts';
import { classifyBilling, describeModel } from './model-info.ts';

/** Disables Codex's built-in shell, image, sub-agent, hook, notify, skill, plugin, app and web tools. */
export const CODEX_ISOLATION_ARGS = [
  'app-server',
  '--stdio',
  '-c',
  'features.shell_tool=false',
  '-c',
  'features.unified_exec=false',
  '-c',
  'features.incremental_exec_tools=false',
  '-c',
  'features.incremental_tools=false',
  '-c',
  'features.incremental_tools_legacy=false',
  '-c',
  'features.sleep_tool=false',
  '-c',
  'features.multi_agent=false',
  '-c',
  'features.multi_agent_v2=false',
  '-c',
  'agents.enabled=false',
  '-c',
  'features.hooks=false',
  '-c',
  'notify=[]',
  '-c',
  'features.goals=false',
  '-c',
  'features.view_image=false',
  '-c',
  'features.image_generation=false',
  '-c',
  'features.plugins=false',
  '-c',
  'features.apps=false',
  '-c',
  'features.browser_use=false',
  '-c',
  'skills.include_instructions=false',
  '-c',
  'skills.bundled.enabled=false',
  '-c',
  'web_search="disabled"',
  '-c',
  'project_doc_max_bytes=0',
];

const CLIENT_INFO = { name: 'probe', title: 'Probe', version: '1.0.0' };
const INITIALIZE_CAPABILITIES = { experimentalApi: true };

/** Granular policy: only MCP elicitations reach `CodexRpc`; every other approval is refused. */
export const CODEX_APPROVAL_POLICY = {
  granular: {
    sandbox_approval: false,
    rules: false,
    skill_approval: false,
    request_permissions: false,
    mcp_elicitations: true,
  },
};

export interface CodexAccount {
  type: 'chatgpt' | 'apiKey' | 'amazonBedrock' | 'gcp';
}

export interface CodexModel {
  id: string;
  model: string;
  displayName?: string;
  inputModalities?: string[];
}

export interface CodexSessionState {
  threadId?: string;
  activeTurnId?: string;
  completedTurns: Set<string>;
  abortedTurns: Set<string>;
  pendingStart?: Promise<void>;
  isAborting: boolean;
  onInterrupted?: () => void;
}

export async function listCodexModels(path: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  const workDir = createWorkDir('probe-codex-');
  const process = startHarnessProcess({ path, args: CODEX_ISOLATION_ARGS, workDir, env: {}, signal });
  const rpc = new CodexRpc(process, () => {});
  try {
    await initializeServer(rpc);
    const { account }: { account: CodexAccount | null } = await rpc.request('account/read', { refreshToken: false });
    if (!account) {
      await process.stop();
      return [];
    }
    const models = await fetchAllModels(rpc);
    await process.stop();
    return toCodexModels(models, account);
  } catch (error) {
    await process.stop();
    throw error;
  }
}

export async function startCodexSession(path: string, options: SessionOptions): Promise<HarnessSession> {
  const workDir = createWorkDir('probe-codex-');
  const process = startHarnessProcess({
    path,
    args: CODEX_ISOLATION_ARGS,
    workDir,
    env: { PROBE_TOK: options.mcpToken },
    signal: options.signal,
    onExit: (reason) => options.onFailure(reason),
  });
  const state: CodexSessionState = { completedTurns: new Set(), abortedTurns: new Set(), isAborting: false };
  const rpc = new CodexRpc(process, (method, params) => {
    handleCodexNotification(method, params, { ...options, state });
  });
  try {
    await initializeServer(rpc);
    await assertStillSubscription(rpc, options.model);
    state.threadId = await startThread(rpc, workDir, options);
    rpc.ignoreStartupTimeout();
  } catch (error) {
    await process.stop();
    throw error;
  }
  return createSessionControls(rpc, process.stop, state);
}

async function initializeServer(rpc: CodexRpc) {
  await rpc.request('initialize', { clientInfo: CLIENT_INFO, capabilities: INITIALIZE_CAPABILITIES });
  rpc.notify('initialized');
}

async function fetchAllModels(rpc: CodexRpc) {
  const allModels: CodexModel[] = [];
  let cursor: string | null = null;
  do {
    const page: { data: CodexModel[]; nextCursor: string | null } = await rpc.request('model/list', {
      includeHidden: false,
      cursor,
    });
    allModels.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return allModels;
}

export function toCodexModels(models: CodexModel[], account: CodexAccount): ModelInfo[] {
  const { providerId, authMethod } = describeAccount(account);
  return models.map((model) =>
    describeModel({
      harness: 'codex',
      providerId,
      modelId: model.model || model.id,
      label: model.displayName || model.model || model.id,
      vision: !!model.inputModalities?.includes('image'),
      authMethod,
    }),
  );
}

export function describeAccount(account: CodexAccount): { providerId: string; authMethod: string } {
  switch (account.type) {
    case 'chatgpt':
      return { providerId: 'openai', authMethod: 'oauth' };
    case 'apiKey':
      return { providerId: 'openai', authMethod: 'api_key' };
    case 'amazonBedrock':
      return { providerId: 'amazon-bedrock', authMethod: 'api_key' };
    case 'gcp':
      return { providerId: 'gcp', authMethod: 'api_key' };
  }
}

async function assertStillSubscription(rpc: CodexRpc, model: ModelInfo) {
  if (model.billing !== 'subscription') return;
  const { account }: { account: CodexAccount | null } = await rpc.request('account/read', { refreshToken: false });
  const authMethod = account ? describeAccount(account).authMethod : undefined;
  if (!account || classifyBilling({ ...model, authMethod }) !== 'subscription')
    throw Error('Codex authentication changed. Refresh models.');
}

async function startThread(rpc: CodexRpc, workDir: string, options: SessionOptions): Promise<string> {
  const { config }: { config?: { mcp_servers?: Record<string, unknown> } } = await rpc.request('config/read', {
    includeLayers: false,
  });
  const params = buildThreadStartParams(workDir, options, Object.keys(config?.mcp_servers ?? {}));
  const started: { thread: { id: string }; model?: string; modelProvider?: string } = await rpc.request(
    'thread/start',
    params,
  );
  assertThreadModel(started, options.model);
  return started.thread.id;
}

export function buildThreadStartParams(
  workDir: string,
  options: Pick<SessionOptions, 'model' | 'systemPrompt' | 'mcpUrl'>,
  existingServers: string[],
) {
  const mcpServers: Record<string, unknown> = {
    ...Object.fromEntries(existingServers.filter((name) => name !== 'probe').map((name) => [name, { enabled: false }])),
    probe: { url: options.mcpUrl, bearer_token_env_var: 'PROBE_TOK', enabled: true },
  };
  return {
    model: options.model.modelId,
    modelProvider: options.model.providerId,
    cwd: workDir,
    approvalPolicy: CODEX_APPROVAL_POLICY,
    approvalsReviewer: 'user',
    sandbox: 'read-only',
    environments: [],
    baseInstructions: options.systemPrompt,
    ephemeral: true,
    config: { mcp_servers: mcpServers },
  };
}

function assertThreadModel(started: { model?: string; modelProvider?: string }, chosen: ModelInfo) {
  if (started.model && started.model !== chosen.modelId)
    throw Error(`Codex selected ${started.model} instead of ${chosen.modelId}`);
  if (started.modelProvider && started.modelProvider !== chosen.providerId)
    throw Error(`Codex used provider ${started.modelProvider} instead of ${chosen.providerId}`);
}

function createSessionControls(
  rpc: CodexRpc,
  stopProcess: () => Promise<void>,
  state: CodexSessionState,
): HarnessSession {
  const startTurn = async (text: string) => {
    const input = [{ type: 'text', text, text_elements: [] }];
    const promise = (async () => {
      const started: { turn: { id: string } } = await rpc.request('turn/start', {
        threadId: state.threadId!,
        input,
        effort: 'low',
      });
      if (!state.completedTurns.has(started.turn.id)) state.activeTurnId = started.turn.id;
    })();
    state.pendingStart = promise;
    try {
      await promise;
    } finally {
      if (state.pendingStart === promise) state.pendingStart = undefined;
    }
  };
  return {
    prompt: startTurn,
    async steer(text) {
      await state.pendingStart?.catch(() => {});
      if (!state.activeTurnId) return startTurn(text);
      const input = [{ type: 'text', text, text_elements: [] }];
      try {
        await rpc.request('turn/steer', {
          threadId: state.threadId!,
          expectedTurnId: state.activeTurnId,
          input,
        });
      } catch (error) {
        if (!isNoActiveTurnError(error)) throw error;
        await startTurn(text);
      }
    },
    async abort() {
      await state.pendingStart?.catch(() => {});
      if (!state.activeTurnId) return;
      const turnId = state.activeTurnId;
      state.abortedTurns.add(turnId);
      state.isAborting = true;
      const interrupted = new Promise<void>((resolve) => {
        state.onInterrupted = resolve;
      });
      await rpc.request('turn/interrupt', { threadId: state.threadId!, turnId }).catch(() => {});
      await Promise.race([interrupted, sleep(600)]);
      state.isAborting = false;
    },
    dispose: stopProcess,
  };
}

function isNoActiveTurnError(error: unknown) {
  return /no active turn|expectedTurnId|not in progress|already completed|turn.*mismatch/i.test(String(error));
}

type CodexListeners = Pick<SessionOptions, 'onUsage' | 'onIdle' | 'onFailure' | 'onThrottled'> & {
  state: CodexSessionState;
};

export function handleCodexNotification(method: string, params: any, listeners: CodexListeners) {
  const { state } = listeners;
  if (state.threadId && params?.threadId && params.threadId !== state.threadId) return;
  if (method === 'turn/started' && params?.turn?.id) {
    if (!state.completedTurns.has(params.turn.id)) state.activeTurnId = params.turn.id;
    return;
  }
  if (method === 'thread/tokenUsage/updated' && params?.tokenUsage?.total) {
    listeners.onUsage(readCodexUsage(params.tokenUsage.total));
    return;
  }
  if (method === 'error' && params?.willRetry && isRateLimitError(params.error)) {
    listeners.onThrottled(0);
    return;
  }
  if (method !== 'turn/completed' || !params?.turn) return;
  if (params.turn.id) state.completedTurns.add(params.turn.id);
  state.activeTurnId = undefined;
  const { status, error } = params.turn;
  if (status === 'completed') listeners.onIdle();
  else if (status === 'interrupted') {
    const wasRequested = state.isAborting || (params.turn.id && state.abortedTurns.has(params.turn.id));
    if (wasRequested) state.onInterrupted?.();
    else listeners.onFailure(error?.message || 'Codex turn interrupted');
  } else if (status === 'failed') listeners.onFailure(error?.message || 'Codex turn failed');
}

function isRateLimitError(error: any) {
  const info = error?.codexErrorInfo;
  if (info === 'rateLimitExceeded') return true;
  if (
    info &&
    typeof info === 'object' &&
    (info.responseStreamDisconnected?.httpStatusCode === 429 ||
      info.httpConnectionFailed?.httpStatusCode === 429 ||
      info.responseStreamConnectionFailed?.httpStatusCode === 429)
  )
    return true;
  return /rate.?limit|429/i.test(error?.message ?? '');
}

interface CodexTokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

/** Codex's `inputTokens` includes cached input; Probe counts cached input separately in `cacheReadTokens`. */
export function readCodexUsage(usage: CodexTokenUsage): Usage {
  return {
    inputTokens: Math.max(0, (usage.inputTokens ?? 0) - (usage.cachedInputTokens ?? 0)),
    outputTokens: usage.outputTokens ?? 0,
    cacheReadTokens: usage.cachedInputTokens ?? 0,
    costUsd: 0,
  };
}
