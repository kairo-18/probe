import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Billing } from '@probe/contract';
import type { HarnessAdapter, HarnessSession, SessionOptions } from '../harness/harness-adapter.ts';
import { describeModel } from '../harness/model-info.ts';

export const SCRIPTED_MODEL_REF = 'pi:fake/script';

export type CallTool = (name: string, args?: Record<string, unknown>) => Promise<string>;
/** Plays the model's part: called once per prompt with the tools a real model would get. */
export type TesterScript = (
  callTool: CallTool,
  options: SessionOptions,
  prompt: string,
  toolNames: string[],
) => Promise<void>;

export type SteerHandler = (text: string, options: SessionOptions) => void | Promise<void>;

/** A harness for tests that runs a script instead of a model, through the same MCP endpoint. */
export function createScriptedHarness(
  script: TesterScript,
  billing: Billing = 'local',
  onSteer?: SteerHandler,
): HarnessAdapter {
  const model = {
    ...describeModel({ harness: 'pi', providerId: 'fake', modelId: 'script', label: 'Script', vision: false }),
    billing,
    ...(billing === 'local' ? { billingLabel: 'Local model' } : {}),
  };
  return {
    id: 'pi',
    async detect() {
      return { id: 'pi', label: 'Script', path: null, version: '1', status: 'ready', detail: 'Ready', models: [model] };
    },
    start: (options) => startScriptedSession(script, options, onSteer),
  };
}

async function startScriptedSession(
  script: TesterScript,
  options: SessionOptions,
  onSteer?: SteerHandler,
): Promise<HarnessSession> {
  const client = await connectClient(options);
  const toolNames = (await client.listTools()).tools.map((tool) => tool.name);
  const callTool = createToolCaller(client);

  /** A turn that was aborted or replaced must not report back. */
  let currentTurn = 0;
  return {
    async prompt(message) {
      const turn = ++currentTurn;
      const ifCurrent = (report: () => void) => {
        if (turn === currentTurn) report();
      };
      void script(callTool, options, message, toolNames).then(
        () => ifCurrent(() => options.onIdle()),
        (error) => ifCurrent(() => options.onFailure(String(error))),
      );
    },
    async abort() {
      currentTurn++;
    },
    async steer(text) {
      await onSteer?.(text, options);
    },
    async dispose() {
      currentTurn++;
      await client.close();
    },
  };
}

async function connectClient({ mcpUrl, mcpToken }: SessionOptions) {
  const client = new Client({ name: 'script', version: '1' });
  const headers = { Authorization: 'Bearer ' + mcpToken };
  await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers } }));
  return client;
}

function createToolCaller(client: Client): CallTool {
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text || '';
    if (result.isError) throw Error(text);
    return text;
  };
}
