// Isolated deterministic micro-benchmark for each native Playwright detection phase.
// Usage: node eval/native-checks-bench.ts [--iterations 10] [--out /tmp/probe-native-eval/micro-bench.json]
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { extractCssBreakpoints, probeRouteBreakpoints } from '../packages/engine/src/browser/breakpoint-probe.ts';
import { findBrokenImages } from '../packages/engine/src/browser/broken-images.ts';
import { openTab } from '../packages/engine/src/browser/browser-tab.ts';
import { findActionableConsoleErrors } from '../packages/engine/src/browser/console-errors.ts';
import { scrollsSideways } from '../packages/engine/src/browser/elements.ts';
import { launchBrowser } from '../packages/engine/src/browser/launch-browser.ts';
import { findObstructedControls } from '../packages/engine/src/browser/obstructed-controls.ts';

type Browser = Awaited<ReturnType<typeof launchBrowser>>;

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const FIXTURES: Record<string, string> = {
  '/img-clean': `<!doctype html><html><body>
    ${Array.from({ length: 12 }, (_, idx) => `<img src="/ok.png?v=${idx}" alt="Good ${idx}" width="60" height="60">`).join('')}
    <img src="/missing-hidden.png" style="display:none" alt="Hidden">
    <div style="height:2600px"></div>
    <img src="/missing-lazy.png" loading="lazy" alt="Lazy" width="60" height="60">
  </body></html>`,
  '/img-broken': `<!doctype html><html><body>
    <img src="/ok.png" alt="Good" width="60" height="60">
    <img src="/broken-product.png" alt="Broken" width="80" height="60">
  </body></html>`,
  '/overflow-clean': `<!doctype html><html><body style="margin:0">
    <div style="width:100%;overflow-x:auto"><table style="width:1600px"><tr><td>Scrollable data table</td></tr></table></div>
  </body></html>`,
  '/overflow-real': `<!doctype html><html><body style="margin:0">
    <div style="width:1400px;height:40px">Overflows viewport</div>
  </body></html>`,
  '/obstruct-clean': `<!doctype html><html><body style="margin:0;height:2000px">
    <header style="position:fixed;top:0;left:0;right:0;height:56px;background:#222;z-index:10">Nav</header>
    <div style="height:400px"></div>
    ${Array.from({ length: 16 }, (_, idx) => `<button style="height:36px;width:120px;margin:4px">Action ${idx}</button>`).join('')}
    <div style="overflow:hidden;height:0"><a href="/x" style="display:block;height:36px">Collapsed link</a></div>
    <div style="height:900px"></div>
  </body></html>`,
  '/obstruct-real': `<!doctype html><html><body style="margin:0;height:1200px">
    <div style="height:1140px"></div>
    <button style="height:40px;width:180px">Continue</button>
    <div class="fare-bar" style="position:fixed;bottom:0;left:0;right:0;height:84px;background:#111;z-index:20">Bar</div>
  </body></html>`,
  '/bp-clean': `<!doctype html><html><head><style>
    body{margin:0}.card{width:100%;box-sizing:border-box}
    @media(max-width:576px){.card{padding:4px}}
    @media(max-width:768px){.card{padding:8px}}
    @media(min-width:992px){.card{padding:16px}}
  </style></head><body><div class="card"><button style="height:36px;width:120px">OK</button></div></body></html>`,
  '/bp-overflow': `<!doctype html><html><head><style>
    body{margin:0}.card{width:320px}
    @media(max-width:768px){.card{width:900px}}
  </style></head><body><div class="card"><button style="height:36px;width:120px">OK</button></div></body></html>`,
  '/bp-obstructed': `<!doctype html><html><head><style>
    body{margin:0;overflow-x:hidden}
    .bar{display:none}
    @media(max-width:768px){.bar{display:block;position:fixed;inset:0;background:#111;z-index:20}}
  </style></head><body><button style="height:40px;width:160px">Continue</button><div class="bar">Cover</div></body></html>`,
};

interface PhaseResult {
  phase: string;
  fixture: string;
  expectPositive: boolean;
  iterations: number;
  medianMs: number;
  p95Ms: number;
  hits: number;
  falsePositives: number;
  falseNegatives: number;
}

const { values: options } = parseArgs({
  options: {
    iterations: { type: 'string', default: '10' },
    out: { type: 'string', default: '/tmp/probe-native-eval/micro-bench.json' },
  },
});

const PAGE_SPECS: Array<{
  route: string;
  phase: string;
  positive: boolean;
  viewport: { w: number; h: number };
  run: (page: Awaited<ReturnType<typeof openTab>>['page']) => Promise<unknown>;
}> = [
  { route: '/img-clean', phase: 'brokenImage', positive: false, viewport: { w: 1280, h: 800 }, run: findBrokenImages },
  { route: '/img-broken', phase: 'brokenImage', positive: true, viewport: { w: 1280, h: 800 }, run: findBrokenImages },
  {
    route: '/overflow-clean',
    phase: 'horizontalOverflow',
    positive: false,
    viewport: { w: 390, h: 844 },
    run: scrollsSideways,
  },
  {
    route: '/overflow-real',
    phase: 'horizontalOverflow',
    positive: true,
    viewport: { w: 390, h: 844 },
    run: scrollsSideways,
  },
  {
    route: '/obstruct-clean',
    phase: 'obstructedControls',
    positive: false,
    viewport: { w: 390, h: 640 },
    run: findObstructedControls,
  },
  {
    route: '/obstruct-real',
    phase: 'obstructedControls',
    positive: true,
    viewport: { w: 390, h: 640 },
    run: findObstructedControls,
  },
];

const iterations = Number(options.iterations);
const results = await runMicroBenchmark(iterations);
await mkdir(path.dirname(options.out), { recursive: true });
await writeFile(options.out, JSON.stringify({ iterations, results }, null, 2) + '\n');
console.table(results);
console.log('Saved ' + options.out);

async function runMicroBenchmark(count: number): Promise<PhaseResult[]> {
  const { server, baseUrl } = await startFixtureServer();
  const browser = await launchBrowser();
  try {
    const out: PhaseResult[] = [await benchConsoleErrors(count), await benchCleanConsoleErrors(count)];
    for (const spec of PAGE_SPECS) {
      out.push(
        await benchPagePhase(browser, baseUrl, spec.route, spec.phase, spec.positive, spec.viewport, count, spec.run),
      );
    }
    const bpCount = Math.min(count, 5);
    out.push(await benchBreakpoints(browser, baseUrl, '/bp-clean', false, bpCount));
    out.push(await benchBreakpoints(browser, baseUrl, '/bp-overflow', true, bpCount, 'horizontalOverflow'));
    out.push(await benchBreakpoints(browser, baseUrl, '/bp-obstructed', true, bpCount, 'obstructedControl'));
    return out;
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function benchConsoleErrors(count: number): Promise<PhaseResult> {
  const batch = [
    { level: 'error' as const, message: 'Failed to load resource: the server responded with a status of 404' },
    { level: 'error' as const, message: 'Failed to load resource: net::ERR_BLOCKED_BY_CLIENT' },
    { level: 'error' as const, message: 'ResizeObserver loop completed with undelivered notifications.' },
    { level: 'error' as const, message: 'ERROR RuntimeError: NG0100: ExpressionChanged at row 12' },
    { level: 'error' as const, message: 'ERROR RuntimeError: NG0100: ExpressionChanged at row 99' },
  ];
  const samples: number[] = [];
  let hits = 0;
  let falsePositives = 0;
  for (let run = 0; run < count; run++) {
    const started = performance.now();
    const found = findActionableConsoleErrors(batch);
    samples.push(performance.now() - started);
    if (found.length === 1) hits++;
    if (found.length > 1) falsePositives++;
  }
  return summarize('consoleErrorFilter', 'mixed-5-entries', true, samples, hits, falsePositives, count - hits);
}

async function benchCleanConsoleErrors(count: number): Promise<PhaseResult> {
  const batch = [
    { level: 'error' as const, message: 'Failed to load resource: the server responded with a status of 404' },
    { level: 'error' as const, message: 'Failed to load resource: net::ERR_BLOCKED_BY_CLIENT' },
    { level: 'error' as const, message: 'ResizeObserver loop completed with undelivered notifications.' },
    { level: 'warn' as const, message: 'Deprecation warning: legacy CSS rule' },
  ];
  const samples: number[] = [];
  let hits = 0;
  for (let run = 0; run < count; run++) {
    const started = performance.now();
    const found = findActionableConsoleErrors(batch);
    samples.push(performance.now() - started);
    if (found.length > 0) hits++;
  }
  return summarize('consoleErrorFilter', 'clean-only-4-entries', false, samples, hits, hits, 0);
}

async function benchPagePhase<Result>(
  browser: Browser,
  baseUrl: string,
  routePath: string,
  phase: string,
  expectPositive: boolean,
  viewport: { w: number; h: number },
  count: number,
  checkFn: (page: Awaited<ReturnType<typeof openTab>>['page']) => Promise<Result>,
): Promise<PhaseResult> {
  const tab = await openTab(browser, { targetUrl: baseUrl, viewport, localOnly: true, instructions: '' });
  try {
    await tab.act({ do: 'goto', path: routePath });
    const samples: number[] = [];
    let hits = 0;
    for (let run = 0; run < count; run++) {
      const started = performance.now();
      const result = await checkFn(tab.page);
      samples.push(performance.now() - started);
      const detected = Array.isArray(result) ? result.length > 0 : Boolean(result);
      if (detected) hits++;
    }
    const falsePositives = expectPositive ? 0 : hits;
    const falseNegatives = expectPositive ? count - hits : 0;
    return summarize(phase, routePath, expectPositive, samples, hits, falsePositives, falseNegatives);
  } finally {
    await tab.close();
  }
}

async function benchBreakpoints(
  browser: Browser,
  baseUrl: string,
  routePath: string,
  expectPositive: boolean,
  count: number,
  expectedKind?: 'horizontalOverflow' | 'obstructedControl' | 'brokenImage',
): Promise<PhaseResult> {
  const tab = await openTab(browser, {
    targetUrl: baseUrl,
    viewport: { w: 1280, h: 800 },
    localOnly: true,
    instructions: '',
  });
  try {
    await tab.act({ do: 'goto', path: routePath });
    const samples: number[] = [];
    let hits = 0;
    let falsePositives = 0;
    for (let run = 0; run < count; run++) {
      const started = performance.now();
      const breakpoints = await extractCssBreakpoints(tab.page, 1280);
      const issues = await probeRouteBreakpoints({
        openTarget: (tabOpts) => openTab(browser, tabOpts),
        baseTabOptions: { targetUrl: baseUrl, localOnly: true, instructions: '' },
        routePath,
        breakpoints,
        currentViewport: { w: 1280, h: 800 },
        baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
      });
      samples.push(performance.now() - started);
      if (expectedKind) {
        if (issues.some((issue) => issue.kind === expectedKind)) hits++;
        if (issues.some((issue) => issue.kind !== expectedKind)) falsePositives++;
      } else if (issues.length > 0) {
        hits++;
      }
    }
    const finalFalsePositives = expectPositive ? falsePositives : hits;
    const falseNegatives = expectPositive ? count - hits : 0;
    return summarize('breakpointProbe', routePath, expectPositive, samples, hits, finalFalsePositives, falseNegatives);
  } finally {
    await tab.close();
  }
}

function summarize(
  phase: string,
  fixture: string,
  expectPositive: boolean,
  samples: number[],
  hits: number,
  falsePositives: number,
  falseNegatives: number,
): PhaseResult {
  const sorted = [...samples].sort((first, second) => first - second);
  const medianMs = round2(sorted[Math.floor(sorted.length / 2)] ?? 0);
  const p95Ms = round2(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0);
  return {
    phase,
    fixture,
    expectPositive,
    iterations: samples.length,
    medianMs,
    p95Ms,
    hits,
    falsePositives,
    falseNegatives,
  };
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

async function startFixtureServer() {
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/ok.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(VALID_PNG);
      return;
    }
    const html = FIXTURES[pathname];
    if (html) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
      return;
    }
    response.writeHead(404);
    response.end('Not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Fixture server failed to bind');
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}
