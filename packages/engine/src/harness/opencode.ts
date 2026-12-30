import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ModelInfo, Usage } from '@probe/contract';
import { createLineSplitter } from '../shared/line-splitter.ts';
import { forgetOldPages } from './forget-old-pages.ts';
import type { HarnessSession, SessionOptions } from './harness-adapter.ts';
import { createWorkDir, type HarnessProcess, startHarnessProcess } from './harness-process.ts';
import { describeModel } from './model-info.ts';

const AGENT_ID = 'probe-tester';

/** A running `opencode serve` whose Probe agent is loaded. */
interface OpenCodeServer {
  process: HarnessProcess;
  workDir: string;
  url: string;
  headers: Record<string, string>;
  request: ApiRequest;
}
type ApiRequest = (route: string, body?: unknown, method?: string) => Promise<any>;

export async function listOpenCodeModels(path: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  return withServer(path, { signal }, async (server) => {
    const models = await fetchModels(server.request);
    await server.process.stop();
    return models;
  });
}

export async function startOpenCodeSession(path: string, options: SessionOptions): Promise<HarnessSession> {
  return withServer(path, { signal: options.signal, session: options }, async (server) => {
    await assertModelUnchanged(server.request, options.model);
    const sessionId = await createSession(server, options);
    return connectToSession(server, sessionId, options);
  });
}

interface ServerOptions {
  signal?: AbortSignal;
  /** Absent when the server only lists models. */
  session?: SessionOptions;
}

/** Starts a server for `use`. If anything fails on the way, the server is stopped. */
async function withServer<T>(path: string, options: ServerOptions, use: (server: OpenCodeServer) => Promise<T>) {
  const { signal, session } = options;
  const workDir = createWorkDir('probe-oc-');
  const password = crypto.randomUUID();
  writeFileSync(join(workDir, 'opencode.json'), JSON.stringify(buildConfig(workDir, session)));

  const process = startHarnessProcess({
    path,
    args: ['serve', '--hostname', '127.0.0.1', '--port', '0'],
    workDir,
    env: {
      XDG_CONFIG_HOME: join(workDir, 'config'),
      OPENCODE_SERVER_PASSWORD: password,
      PROBE_TOK: session?.mcpToken,
    },
    signal,
    onExit: session && ((reason) => session.onFailure(reason)),
  });
  try {
    process.starting.throwIfAborted();
    const url = await waitForServerUrl(process);
    const headers = {
      authorization: 'Basic ' + btoa('opencode:' + password),
      'content-type': 'application/json',
    };
    const request = createApiRequest(url, headers, workDir, process.running);
    await waitForAgent(request, process.starting);
    return await use({ process, workDir, url, headers, request });
  } catch (error) {
    await process.stop();
    throw error;
  }
}

/** The agent may use Probe's tools and nothing else. */
function buildConfig(workDir: string, session?: SessionOptions) {
  const probeServer = session && {
    type: 'remote',
    url: session.mcpUrl,
    oauth: false,
    codemode: false,
    headers: { Authorization: 'Bearer {env:PROBE_TOK}' },
  };
  return {
    agents: {
      [AGENT_ID]: {
        mode: 'primary',
        description: 'QA tester',
        system: session?.systemPrompt ?? 'Test',
        permissions: [
          { action: '*', resource: '*', effect: 'deny' },
          { action: 'probe_*', resource: '*', effect: 'allow' },
        ],
      },
    },
    providers: session && limitSilence(session),
    plugins: session && [writeForgetPlugin(workDir)],
    mcp: probeServer && { servers: { probe: probeServer } },
  };
}

/** OpenCode waits for minutes, then tries again by itself. A model on this computer may be slow for good reason. */
function limitSilence({ model: { providerId, billing }, longestSilenceMs }: SessionOptions) {
  if (!longestSilenceMs || billing === 'local') return undefined;
  return { [providerId]: { settings: { chunkTimeout: longestSilenceMs, headerTimeout: longestSilenceMs } } };
}

/** An OpenCode plugin that forgets old pages. OpenCode only loads plugins from a folder of their own. */
function writeForgetPlugin(workDir: string) {
  const folder = join(workDir, 'probe-forget');
  mkdirSync(folder);
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({ name: 'probe-forget', type: 'module', main: 'index.js' }),
  );
  writeFileSync(
    join(folder, 'index.js'),
    `${forgetOldPages.toString()}
export default {
  id: 'probe.forget-old-pages',
  setup: (context) => context.session.hook('context', (event) => { event.messages = ${forgetOldPages.name}(event.messages); }),
};`,
  );
  return folder;
}

function waitForServerUrl({ child, starting }: HarnessProcess) {
  return new Promise<string>((resolve, reject) => {
    const cleanUp = () => {
      starting.removeEventListener('abort', onAbort);
      child.stdout.off('data', onData);
    };
    const onAbort = () => {
      cleanUp();
      reject(starting.reason);
    };
    const onData = createLineSplitter((line) => {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (!url) return;
      cleanUp();
      resolve(url);
    });
    starting.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', onData);
  });
}

function createApiRequest(
  serverUrl: string,
  headers: Record<string, string>,
  workDir: string,
  running: AbortSignal,
): ApiRequest {
  const location = '?location%5Bdirectory%5D=' + encodeURIComponent(workDir);
  return async (route, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch(serverUrl + '/api/' + route + location, {
      method,
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.any([running, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok) throw Error('OpenCode ' + route + ' returned ' + response.status);
    if (response.status === 204) return null;
    return ((await response.json()) as { data: unknown }).data;
  };
}

/** Until Probe's agent is listed, the model catalog is wrong and OpenAI models route to the paid API. */
async function waitForAgent(request: ApiRequest, starting: AbortSignal) {
  const isAgentReady = async () => (await request('agent')).some((agent: { id: string }) => agent.id === AGENT_ID);
  while (!(await isAgentReady())) await sleep(200, undefined, { signal: starting });
}

interface OpenCodeModel {
  providerID: string;
  id: string;
  name: string;
  capabilities: { input?: string[] };
}
interface OpenCodeIntegration {
  id: string;
  connections: { method: string }[];
}

async function fetchModels(request: ApiRequest): Promise<ModelInfo[]> {
  const integrations: OpenCodeIntegration[] = await request('integration');
  const models: OpenCodeModel[] = await request('model');
  return models.map((model) =>
    describeModel({
      harness: 'opencode',
      providerId: model.providerID,
      modelId: model.id,
      label: model.name,
      vision: !!model.capabilities.input?.includes('image'),
      authMethod: findAuthMethod(integrations, model.providerID),
    }),
  );
}

function findAuthMethod(integrations: OpenCodeIntegration[], providerId: string) {
  const integrationId = providerId === 'opencode-go' ? 'opencode' : providerId;
  return integrations.find((integration) => integration.id === integrationId)?.connections[0]?.method;
}

async function assertModelUnchanged(request: ApiRequest, chosen: ModelInfo) {
  const models = await fetchModels(request);
  const isUnchanged = models.some((model) => model.ref === chosen.ref && model.billing === chosen.billing);
  if (!isUnchanged) throw Error('Model or billing changed. Refresh models.');
}

async function createSession({ request, workDir }: OpenCodeServer, { title, model }: SessionOptions) {
  const session: { id: string } = await request('session', {
    agent: AGENT_ID,
    title,
    model: { providerID: model.providerId, id: model.modelId },
    location: { directory: workDir },
  });
  return session.id;
}

async function connectToSession(
  server: OpenCodeServer,
  sessionId: string,
  options: SessionOptions,
): Promise<HarnessSession> {
  const { request, process } = server;
  const sessionRoute = 'session/' + sessionId;
  let onInterrupted: (() => void) | undefined;

  const eventStream = await openEventStream(server);
  void readEvents(eventStream, sessionId, {
    ...options,
    onInterrupted: () => onInterrupted?.(),
  }).catch((error) => {
    if (!process.running.aborted) options.onFailure(error.message);
  });

  const sendMessage = async (text: string) => {
    await request(sessionRoute + '/prompt', { text, delivery: 'steer' });
  };
  return {
    prompt: sendMessage,
    steer: sendMessage,
    async abort() {
      const interrupted = new Promise<void>((resolve) => {
        onInterrupted = resolve;
      });
      await request(sessionRoute + '/interrupt', {});
      await Promise.race([interrupted, sleep(600)]);
    },
    async dispose() {
      const deleted = request(sessionRoute, undefined, 'DELETE').catch(() => {});
      await Promise.race([deleted, sleep(350, undefined, { ref: false })]);
      await process.stop();
    },
  };
}

async function openEventStream({ url, headers, process }: OpenCodeServer) {
  const response = await fetch(url + '/api/event', { headers, signal: process.running });
  if (!response.ok || !response.body) throw Error('OpenCode events unavailable');
  return response.body;
}

type EventListeners = Pick<SessionOptions, 'onUsage' | 'onIdle' | 'onFailure' | 'onThrottled'> & {
  onInterrupted: () => void;
};

/** Reads server-sent events until the stream ends, which only happens when something went wrong. */
async function readEvents(stream: AsyncIterable<Uint8Array>, sessionId: string, listeners: EventListeners) {
  const decoder = new TextDecoder();
  const readChunk = createLineSplitter((line) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice('data:'.length).trim();
    if (!payload) return;
    let parsed: { type?: string; data?: any };
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    if (parsed.type && parsed.data?.sessionID === sessionId) handleSessionEvent(parsed.type, parsed.data, listeners);
  });
  for await (const chunk of stream) readChunk(decoder.decode(chunk, { stream: true }));
  throw Error('OpenCode event stream closed');
}

export function handleSessionEvent(type: string, data: any, listeners: EventListeners) {
  switch (type) {
    case 'session.usage.updated':
      listeners.onUsage(readUsage(data));
      break;
    case 'session.retry.scheduled':
      if (data?.error?.type === 'provider.rate-limit') listeners.onThrottled(Math.max(0, (data.at ?? 0) - Date.now()));
      break;
    case 'session.execution.failed':
      listeners.onFailure([data?.error?.type, data?.error?.message].filter(Boolean).join(' ') || 'OpenCode failed');
      break;
    case 'session.execution.succeeded':
      listeners.onIdle();
      break;
    case 'session.execution.interrupted':
      listeners.onInterrupted();
      break;
  }
}

interface OpenCodeUsage {
  cost?: number;
  /** Totals of the session so far. */
  tokens?: { input?: number; output?: number; reasoning?: number; cache?: { read?: number; write?: number } };
}

/** OpenCode counts reasoning apart from output. Providers bill it as output, and PI includes it there. */
export function readUsage({ cost, tokens }: OpenCodeUsage): Usage {
  return {
    inputTokens: Number(tokens?.input) || 0,
    outputTokens: (Number(tokens?.output) || 0) + (Number(tokens?.reasoning) || 0),
    cacheReadTokens: Number(tokens?.cache?.read) || 0,
    costUsd: Number(cost) || 0,
  };
}
