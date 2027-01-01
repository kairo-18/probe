// Builds a copy of Probe that Probe can test: the real desktop app and engine, with a scripted AI and seeded bugs.
//   node eval/self-test/build-copy.ts [--fixed all | --fixed P1,P3] [--out folder]
// Then: pnpm probe run --electron <folder>. The copy only runs in a profile that Probe made for a test.
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { SEEDED_PROBE_BUGS } from './seeded-bugs.ts';

const DESKTOP = path.join(import.meta.dirname, '../../apps/desktop');
/** Next to the packaged app, where Electron and Playwright are installed. */
export const COPIES = path.join(DESKTOP, 'release');
/** Links to Probe belong to the user's own copy, whoever starts this one. */
const REGISTERS_LINKS = "app.setAsDefaultProtocolClient('probe');";
const run = promisify(execFile);
const { build: bundle } = createRequire(path.join(DESKTOP, 'package.json'))('esbuild') as {
  build: (options: Record<string, unknown>) => Promise<unknown>;
};

const SAMPLE_SITE = path.join(import.meta.dirname, '../../fixtures/skerry');
const ENGINE_PACKAGE = path.join(import.meta.dirname, '../../packages/engine/package.json');

export interface CopyOptions {
  out: string;
  /** IDs of the bugs that are left out, or all. */
  fixed: 'all' | readonly string[];
  /** Recorded sessions, see `recordSessions`. */
  recorded: string;
}

/** Changes in the source, by absolute path. */
type SourceEdits = Map<string, (source: string) => string>;

export async function buildCopy({ out, fixed, recorded }: CopyOptions) {
  const edits = collectEdits(fixed);
  rmSync(out, { recursive: true, force: true });
  await buildPages(out, edits);
  await buildShellAndEngine(out, edits, recorded);
  // The sample site reads its files from next to its code.
  for (const name of ['index.html', 'app.js', 'style.css'])
    cpSync(path.join(SAMPLE_SITE, name), path.join(out, 'out', name));
  cpSync(recorded, path.join(out, 'recorded'), { recursive: true });
  const { version } = JSON.parse(readFileSync(path.join(DESKTOP, 'package.json'), 'utf8')) as { version: string };
  const description = { name: 'probe-under-test', productName: 'Probe', version, main: 'out/main.cjs' };
  writeFileSync(path.join(out, 'package.json'), JSON.stringify(description, null, 2));
}

/** The sessions that a new profile starts with. One recording serves every variant. */
export async function recordSessions() {
  const folder = mkdtempSync(path.join(tmpdir(), 'probe-recorded-'));
  await run(process.execPath, [path.join(import.meta.dirname, 'record-sessions.ts'), folder]);
  return folder;
}

function collectEdits(fixed: CopyOptions['fixed']): SourceEdits {
  const edits: SourceEdits = new Map();
  const edit = (file: string, right: string, wrong: string) => {
    const absolute = path.join(DESKTOP, file);
    const before = edits.get(absolute);
    edits.set(absolute, (source) => {
      const current = before ? before(source) : source;
      if (current.split(right).length !== 2) throw Error(`Not found once in ${file}: ${right}`);
      return current.replace(right, () => wrong);
    });
  };
  edit('electron/main.ts', REGISTERS_LINKS, '');
  for (const { id, file, right, wrong } of SEEDED_PROBE_BUGS)
    if (fixed !== 'all' && !fixed.includes(id)) edit(file, right, wrong);
  return edits;
}

/** Vite finds its configuration in its working folder, so it runs from there. */
async function buildPages(out: string, edits: SourceEdits) {
  const { build } = (await import(createRequire(path.join(DESKTOP, 'package.json')).resolve('vite'))) as {
    build: (options: Record<string, unknown>) => Promise<unknown>;
  };
  await build({
    root: DESKTOP,
    logLevel: 'warn',
    build: { outDir: path.join(out, 'dist'), emptyOutDir: true },
    plugins: [
      {
        name: 'edit-source',
        enforce: 'pre',
        transform: (code: string, id: string) => edits.get(id)?.(code),
      },
    ],
  });
}

async function buildShellAndEngine(out: string, edits: SourceEdits, recorded: string) {
  const options = {
    bundle: true,
    platform: 'node',
    target: 'node24',
    logLevel: 'warning',
    outdir: path.join(out, 'out'),
    define: {
      BROWSERS_PATH: JSON.stringify(findBrowsers()),
      COPY_HOME: JSON.stringify('/tmp/probe-app-'),
      RECORDED_IN: JSON.stringify(recorded),
    },
  };
  const editSource = {
    name: 'edit-source',
    setup: (build: { onLoad: (filter: object, load: (file: { path: string }) => object | undefined) => void }) =>
      build.onLoad({ filter: /\.ts$/ }, (file) => {
        const edit = edits.get(file.path);
        return edit && { contents: edit(readFileSync(file.path, 'utf8')), loader: 'ts' };
      }),
  };
  const shellSource = path.join(DESKTOP, 'electron');
  await bundle({
    ...options,
    entryPoints: { main: path.join(shellSource, 'main.ts'), preload: path.join(shellSource, 'preload.ts') },
    format: 'cjs',
    outExtension: { '.js': '.cjs' },
    external: ['electron'],
    plugins: [editSource],
  });
  await bundle({
    ...options,
    entryPoints: {
      engine: path.join(import.meta.dirname, 'locked-down.ts'),
      'engine-copy': path.join(import.meta.dirname, 'copy-engine.ts'),
    },
    format: 'esm',
    outExtension: { '.js': '.mjs' },
    // Bundling Zod can run MCP schemas before their constructors are initialized.
    external: ['playwright-core', 'zod'],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
}

/** Playwright's folder of browsers: the copy has another home folder, where there are none. */
function findBrowsers() {
  const { chromium } = createRequire(ENGINE_PACKAGE)('playwright-core') as {
    chromium: { executablePath: () => string };
  };
  const program = chromium.executablePath();
  const folder = program.slice(0, program.indexOf('/chromium-'));
  if (!existsSync(program)) throw Error('Playwright has no Chromium. Run: npx playwright install chromium');
  return folder;
}

if (process.argv[1] === import.meta.filename) {
  const { values } = parseArgs({ options: { fixed: { type: 'string' }, out: { type: 'string' } } });
  const fixed = values.fixed === 'all' ? 'all' : (values.fixed?.split(',') ?? []);
  const out = path.resolve(values.out ?? path.join(COPIES, 'probe-copy'));
  const recorded = await recordSessions();
  await buildCopy({ out, fixed, recorded }).finally(() => rmSync(recorded, { recursive: true, force: true }));
  console.log(out);
}
