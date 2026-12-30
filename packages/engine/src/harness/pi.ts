import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelInfo } from '@probe/contract';
import type { HarnessSession, SessionOptions } from './harness-adapter.ts';
import { createWorkDir, readHarnessOutput, startHarnessProcess } from './harness-process.ts';
import { classifyBilling, describeModel } from './model-info.ts';
import { forgetOldPages } from './forget-old-pages.ts';
import { PiRpc } from './pi-rpc.ts';

/** Nothing of the user's PI setup loads: no extensions, skills, context files or built-in tools. */
const ISOLATION_ARGS = [
  '--mode',
  'rpc',
  '--no-session',
  '--no-extensions',
  '--no-skills',
  '--no-context-files',
  '--no-prompt-templates',
  '--no-themes',
  '--no-approve',
  '--no-builtin-tools',
];

interface PiModel {
  id: string;
  provider: string;
  name: string;
  input: string[];
}

export async function listPiModels(path: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  const workDir = createWorkDir('probe-pi-');
  const process = startHarnessProcess({ path, args: [...ISOLATION_ARGS, '--no-mcp'], workDir, env: {}, signal });
  const rpc = new PiRpc(process, () => {});
  try {
    await rpc.request('get_state');
    const { models }: { models: PiModel[] } = await rpc.request('get_available_models');
    const providerIds = [...new Set(models.map((model) => model.provider))];
    const authMethods = await readAuthMethods(path, providerIds, workDir, signal);
    await process.stop();
    return models.map((model) =>
      describeModel({
        harness: 'pi',
        providerId: model.provider,
        modelId: model.id,
        label: model.name,
        vision: model.input.includes('image'),
        authMethod: authMethods.get(model.provider),
      }),
    );
  } catch (error) {
    await process.stop();
    throw error;
  }
}

export async function startPiSession(path: string, options: SessionOptions): Promise<HarnessSession> {
  const workDir = createWorkDir('probe-pi-');
  const process = startHarnessProcess({
    path,
    args: [...ISOLATION_ARGS, ...sessionArgs(workDir, options)],
    workDir,
    env: { PROBE_TOK: options.mcpToken },
    signal: options.signal,
    onExit: (reason) => options.onFailure(reason),
  });
  const rpc = new PiRpc(process, createEventHandler(options));
  try {
    const state = await rpc.request('get_state');
    rpc.ignoreStartupTimeout();
    await assertStillSubscription(path, workDir, options);
    assertModelSelected(state, options.model);
  } catch (error) {
    await process.stop();
    throw error;
  }
  return {
    async prompt(text) {
      void rpc.request('prompt', text).catch((error) => {
        if (!process.running.aborted) options.onFailure(error.message);
      });
    },
    async steer(text) {
      await rpc.request('steer', text);
    },
    async abort() {
      await rpc.request('abort');
    },
    dispose: process.stop,
  };
}

function sessionArgs(workDir: string, { model, systemPrompt, mcpUrl }: SessionOptions) {
  return [
    ['-e', 'builtin:mcp'],
    ['-e', writeProbeExtension(workDir, mcpUrl)],
    ['--tools', 'mcp__probe__*'],
    ['--provider', model.providerId],
    ['--model', model.modelId],
    ['--thinking', 'low'],
    ['--system-prompt', systemPrompt],
  ].flat();
}

/** A PI extension that connects Probe's tools and forgets old pages. The token stays in the environment. */
function writeProbeExtension(workDir: string, mcpUrl: string) {
  const file = join(workDir, 'probe.mjs');
  writeFileSync(
    file,
    `${forgetOldPages.toString()}
export default function(pi) {
  pi.registerMcpServer("probe", {url:${JSON.stringify(mcpUrl)}, headers:{Authorization:"Bearer \${PROBE_TOK}"}, exposure:"direct"});
  pi.on("context", ({ messages }) => ({ messages: ${forgetOldPages.name}(messages) }));
}`,
  );
  return file;
}

/**
 * PI reports usage per message; Probe needs the running total.
 * PI repeats a turn that failed for a passing reason, with the same model. Only an error that is still there when PI
 * gives up ends the tester.
 */
export function createEventHandler({
  onIdle,
  onUsage,
  onFailure,
}: Pick<SessionOptions, 'onIdle' | 'onUsage' | 'onFailure'>) {
  const total = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 };
  let lastError: string | null = null;
  return (event: any) => {
    if (event.type === 'agent_settled') {
      if (lastError === null) onIdle();
      else onFailure(lastError);
    }
    if (event.type !== 'message_end' || event.message?.role !== 'assistant') return;
    const { usage, stopReason, errorMessage } = event.message;
    if (usage) {
      total.inputTokens += Number(usage.input) || 0;
      total.outputTokens += Number(usage.output) || 0;
      total.cacheReadTokens += Number(usage.cacheRead) || 0;
      total.costUsd += Number(usage.cost?.total) || 0;
      onUsage({ ...total });
    }
    lastError = stopReason === 'error' ? errorMessage || 'PI model failed' : null;
  };
}

/** Providers whose sign-in cannot be read are left out. */
async function readAuthMethods(path: string, providerIds: string[], workDir: string, signal?: AbortSignal) {
  const authMethods = new Map<string, string>();
  await Promise.all(
    providerIds.map(async (providerId) => {
      try {
        const options = { workDir, timeoutMs: 10_000, signal };
        authMethods.set(providerId, await readAuthMethod(path, providerId, options));
      } catch {
        // Unknown sign-in: the model is shown as "unknown billing".
      }
    }),
  );
  return authMethods;
}

async function readAuthMethod(path: string, providerId: string, options: Parameters<typeof readHarnessOutput>[2]) {
  const output = await readHarnessOutput(path, ['auth', 'check', '--provider', providerId, '--json'], options);
  return JSON.parse(output).authType as string;
}

/** The sign-in may have changed since the user chose a model that costs nothing extra. */
async function assertStillSubscription(path: string, workDir: string, { model, signal }: SessionOptions) {
  if (model.billing !== 'subscription') return;
  const authMethod = await readAuthMethod(path, model.providerId, { workDir, timeoutMs: 5000, signal });
  if (classifyBilling({ ...model, authMethod }) !== 'subscription')
    throw Error('PI authentication changed. Refresh models.');
}

function assertModelSelected(state: { model?: { id: string; provider: string } }, { modelId, providerId }: ModelInfo) {
  if (state.model?.id !== modelId || state.model.provider !== providerId)
    throw Error('PI did not select requested model');
}
