// Bundles the shell and the engine into out/. playwright-core stays external: it loads its own files at run time.
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';

export async function bundle() {
  await rm('out', { recursive: true, force: true });
  const common = { bundle: true, platform: 'node', target: 'node24', sourcemap: true, logLevel: 'warning' };
  await Promise.all([
    build({
      ...common,
      entryPoints: { main: 'electron/main.ts', preload: 'electron/preload.ts' },
      outdir: 'out',
      format: 'cjs',
      outExtension: { '.js': '.cjs' },
      external: ['electron'],
    }),
    build({
      ...common,
      entryPoints: { engine: '../../packages/engine/src/main.ts', cli: '../../packages/engine/src/cli.ts' },
      outdir: 'out',
      format: 'esm',
      outExtension: { '.js': '.mjs' },
      // Bundling Zod can run MCP schemas before their constructors are initialized.
      external: ['playwright-core', 'zod'],
      banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    }),
  ]);
}
if (process.argv[1] === import.meta.filename) await bundle();
