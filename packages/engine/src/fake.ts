import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { modelInfo, type HarnessAdapter, type Start } from './harness.ts';
import type { Billing } from '@probe/contract';

export const fakeRef = 'pi:fake/script';
type Script = (
  call: (name: string, args?: Record<string, unknown>) => Promise<string>,
  options: Start,
  prompt: string,
  tools: string[],
) => Promise<void>;
export function fakeHarness(script: Script, billing: Billing = 'local'): HarnessAdapter {
  const model = { ...modelInfo('pi', 'fake', 'script', 'Script', false), billing };
  return {
    id: 'pi',
    async detect() {
      return { id: 'pi', label: 'Script', path: null, version: '1', status: 'ready', detail: 'Ready', models: [model] };
    },
    async start(options) {
      const client = new Client({ name: 'script', version: '1' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(options.mcpUrl), {
          requestInit: { headers: { Authorization: 'Bearer ' + options.mcpToken } },
        }),
      );
      const tools = (await client.listTools()).tools.map((t) => t.name);
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const res = await client.callTool({ name, arguments: args });
        const text = (res.content as { text: string }[])[0]?.text || '';
        if (res.isError) throw Error(text);
        return text;
      };
      let turn = 0;
      return {
        async prompt(message: string) {
          const current = ++turn;
          void script(call, options, message, tools).then(
            () => {
              if (current === turn) options.idle();
            },
            (e) => {
              if (current === turn) options.fail(String(e));
            },
          );
        },
        async abort() {
          turn++;
        },
        async steer() {},
        async dispose() {
          turn++;
          await client.close();
        },
      };
    },
  };
}
