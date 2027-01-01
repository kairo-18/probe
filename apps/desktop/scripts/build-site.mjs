import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Embed the desktop renderer with the same sample session as the visual tests.
await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['src/main.tsx'],
  outfile: '../site/dist/probe.js',
  bundle: true,
  minify: true,
  loader: { '.woff2': 'dataurl', '.woff': 'dataurl' },
  define: {
    localStorage: 'sessionStorage',
    'location.search': JSON.stringify('?mock&chrome=mock&platform=mac&fresh&paused'),
    'process.env.NODE_ENV': '"production"',
  },
});
