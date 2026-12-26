import { spawn } from 'node:child_process';
import path from 'node:path';
import type { RpcMethod, RpcParams, RpcResponse, RpcResult } from '../packages/contract/src/index.ts';

const ENGINE = path.join(import.meta.dirname, '../packages/engine/src/main.ts');
const STOP_TIMEOUT_MS = 8000;

export type CallRpc = <M extends RpcMethod>(method: M, params: RpcParams<M>) => Promise<RpcResult<M>>;

/** Starts an engine of its own for the evaluation, with an empty data folder. */
export async function startEngineProcess(dataDir: string) {
  const engine = spawn(process.execPath, [ENGINE], {
    env: { ...process.env, PROBE_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const { url, token } = await new Promise<{ url: string; token: string }>((resolve, reject) => {
    let output = '';
    engine.stdout.on('data', (chunk) => {
      output += chunk;
      for (const line of output.split('\n')) {
        const message = parseJson(line);
        if (message?.type === 'ready') resolve(message);
      }
    });
    engine.on('exit', (code) => reject(new Error('engine exited ' + code)));
  });

  const rpc: CallRpc = async (method, params) => {
    const response = await fetch(url + '/rpc', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ method, params }),
    });
    const answer = (await response.json()) as RpcResponse<typeof method>;
    if (!answer.ok) throw new Error(method + ': ' + answer.error.message);
    return answer.result;
  };

  const stop = () =>
    new Promise<void>((resolve) => {
      engine.removeAllListeners('exit');
      engine.on('exit', () => resolve());
      engine.kill('SIGTERM');
      setTimeout(() => {
        engine.kill('SIGKILL');
        resolve();
      }, STOP_TIMEOUT_MS).unref();
    });
  return { rpc, stop };
}

/** Output can end in the middle of a line, or be a log line. */
function parseJson(line: string) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}
