// The engine as a process of its own. The desktop shell starts it and learns its address from the "ready" message.
import { defaultDataDir, startEngine } from './engine/start-engine.ts';
import { stopWithParent } from './shared/stop-with-parent.ts';

export { startEngine };

/** Electron's channel to the desktop shell. Absent when the engine runs under plain Node. */
interface ParentPort extends NodeJS.EventEmitter {
  postMessage(message: unknown): void;
}
const { parentPort } = process as NodeJS.Process & { parentPort?: ParentPort };

async function main() {
  const { url, token, close } = await startEngine({ dataDir: defaultDataDir() });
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

if (parentPort || import.meta.main)
  void main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
