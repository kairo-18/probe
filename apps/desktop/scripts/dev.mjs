// pnpm dev: Vite for the UI, a bundled shell and engine, then Electron.
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import electron from 'electron';
import { bundle } from './bundle.mjs';

await bundle();
const vite = await createServer();
await vite.listen();
const url = vite.resolvedUrls.local[0];
const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...env, PROBE_DEV_URL: url } });
child.on('exit', async (code) => {
  await vite.close();
  process.exit(code ?? 0);
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill('SIGTERM'));
