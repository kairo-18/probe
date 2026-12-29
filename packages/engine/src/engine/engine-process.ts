import { stopWithParent } from '../shared/stop-with-parent.ts';
import { type EngineOptions, startEngine } from './start-engine.ts';

/** Electron's channel to the desktop shell. Absent when the engine runs under plain Node. */
interface ParentPort extends NodeJS.EventEmitter {
  postMessage(message: unknown): void;
}
const { parentPort } = process as NodeJS.Process & { parentPort?: ParentPort };
export const isRunByShell = !!parentPort;

/** Runs an engine for as long as the program that started this process wants it. */
export async function runEngineProcess(options: EngineOptions) {
  const { url, token, close } = await startEngine(options);
  let isStopping = false;
  async function stop() {
    if (isStopping) return;
    isStopping = true;
    await close();
    process.exit(0);
  }

  stopWithParent(() => void stop());
  parentPort?.on('close', () => void stop());
  parentPort?.on('message', (event) => {
    if (event.data?.type === 'shutdown') void stop();
  });
  announce({ type: 'ready', url, token });
}

function announce(message: { type: 'ready'; url: string; token: string }) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Electron's port has no origin.
  if (parentPort) parentPort.postMessage(message);
  else console.log(JSON.stringify(message));
}
