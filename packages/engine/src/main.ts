import { startEngine, defaultDir } from './engine.ts';
export { startEngine };
const port = (process as NodeJS.Process & { parentPort?: NodeJS.EventEmitter & { postMessage(m: unknown): void } })
  .parentPort;
async function main() {
  const parent = process.ppid;
  const { url, token, close } = await startEngine({ dataDir: defaultDir() });
  const ready = { type: 'ready', url, token };
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    await close();
    process.exit(0);
  }
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.once('SIGHUP', stop);
  port?.on('message', (e) => {
    if (e.data?.type === 'shutdown') void stop();
  });
  port?.on('close', stop);
  setInterval(() => {
    if (parent !== process.ppid) void stop();
  }, 500).unref();
  if (port) port.postMessage(ready);
  else console.log(JSON.stringify(ready));
}
if (port || import.meta.main)
  void main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
