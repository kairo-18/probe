import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Browser } from 'playwright-core';
import type { SessionSummary, Tester } from '@probe/contract';
import { buildCandidateWidths, extractCssBreakpoints, probeRouteBreakpoints } from '../src/browser/breakpoint-probe.ts';
import { findBrokenImages, hasBrokenImage, sanitizeImageSrc } from '../src/browser/broken-images.ts';
import { openTab } from '../src/browser/browser-tab.ts';
import { isCheckTrue } from '../src/browser/bug-checks.ts';
import { findActionableConsoleErrors, isActionableConsoleError } from '../src/browser/console-errors.ts';
import { scrollsSideways } from '../src/browser/elements.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { findObstructedControls } from '../src/browser/obstructed-controls.ts';
import { describeEvidence } from '../src/findings/evidence.ts';
import { exportFindings } from '../src/findings/export-findings.ts';
import { verifyByReplay } from '../src/findings/replay-verification.ts';
import { Store } from '../src/storage/store.ts';
import { BugReporter } from '../src/tester/bug-reporter.ts';
import { StepHistory } from '../src/tester/step-history.ts';
import { SymptomTracker } from '../src/tester/symptom-tracker.ts';

const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const ROUTES: Record<string, string> = {
  '/images': `<!doctype html><html><body>
    <img id="good" src="/ok.png" alt="Good photo" width="40" height="40">
    <img id="svg" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='20' height='20'%3E%3Crect width='20' height='20' fill='green'/%3E%3C/svg%3E" alt="Inline SVG">
    <img id="broken" src="/missing-hero.png?token=secret123" alt="Hero product" width="80" height="60">
    <img id="hidden" src="/missing-hidden.png" alt="Hidden" style="display:none">
    <img id="aria-hidden" src="/missing-aria.png" alt="Decorative" aria-hidden="true">
    <img id="empty-src" src="" alt="Empty">
    <div style="height:2600px"></div>
    <img id="lazy-far" src="/missing-lazy.png" loading="lazy" alt="Far lazy" width="80" height="60">
  </body></html>`,
  '/images-clean': `<!doctype html><html><body>
    <img src="/ok.png" alt="Good photo" width="40" height="40">
    <img src="/missing-hidden.png" alt="Hidden" style="visibility:hidden">
    <div style="height:2600px"></div>
    <img src="/missing-lazy.png" loading="lazy" alt="Far lazy" width="80" height="60">
  </body></html>`,
  '/overflow-intentional': `<!doctype html><html><body style="margin:0">
    <div style="width:100%;overflow-x:auto"><table style="width:1800px"><tr><td>Wide table inside scroll box</td></tr></table></div>
  </body></html>`,
  '/overflow-broken': `<!doctype html><html><body style="margin:0">
    <div style="width:1900px;height:40px">Real page overflow</div>
  </body></html>`,
  '/obstructed-real': `<!doctype html><html><body style="margin:0;height:1400px">
    <div style="height:1330px">Top content</div>
    <button id="blocked-btn" style="height:40px;width:180px">Continue</button>
    <div class="sticky-bar" style="position:fixed;bottom:0;left:0;right:0;height:90px;background:#111;color:#fff;z-index:20">Fixed bar</div>
  </body></html>`,
  '/obstructed-scrollable': `<!doctype html><html><body style="margin:0;height:2000px">
    <header style="position:fixed;top:0;left:0;right:0;height:60px;background:#222;z-index:10">Header</header>
    <div style="height:700px">Spacer</div>
    <button style="height:40px;width:160px">Scrollable Button</button>
    <div style="height:900px">Bottom spacer</div>
  </body></html>`,
  '/obstructed-legitimate': `<!doctype html><html><body style="margin:0">
    <button style="position:fixed;top:20px;left:20px;height:40px;width:160px">Behind Modal</button>
    <div class="toast" role="status" style="position:fixed;top:15px;left:15px;width:200px;height:60px;background:#333;z-index:5">Toast</div>
    <div style="overflow:hidden;height:0"><a href="/collapsed" style="display:block;height:36px;width:120px">Collapsed Nav</a></div>
    <dialog open style="position:fixed;top:120px;left:40px;width:240px;height:120px"><button style="height:36px;width:120px">Accept</button></dialog>
  </body></html>`,
  '/breakpoint-bug': `<!doctype html><html><head><style>
    body { margin: 0; }
    .panel { width: 300px; }
    @media (max-width: 768px) { .panel { width: 920px; } }
  </style></head><body>
    <input id="draft" type="text" value="keep-me">
    <div class="panel">Breakpoint panel</div>
  </body></html>`,
  '/breakpoint-clean': `<!doctype html><html><head><style>
    body { margin: 0; }
    .panel { width: 100%; max-width: 100%; box-sizing: border-box; }
    @media (max-width: 768px) { .panel { padding: 8px; } }
    @media (min-width: 992px) { .panel { padding: 16px; } }
  </style></head><body><div class="panel"><button style="height:36px;width:120px">Ready</button></div></body></html>`,
  '/breakpoint-mutating': `<!doctype html><html><head><style>
    body { margin: 0; }
    .panel { width: 300px; }
    @media (max-width: 768px) { .panel { width: 920px; } }
  </style></head><body>
    <div class="panel">Mutating on load</div>
    <script>
      fetch('/mutate-post', { method: 'POST', body: 'unsafe' }).catch(() => {});
      fetch('/mutate-delete', { method: 'DELETE' }).catch(() => {});
      navigator.sendBeacon('/mutate-beacon', 'unsafe');
      fetch('/logout').catch(() => {});
      fetch('/redirect-logout').catch(() => {});
      fetch('/secret-guide.html').catch(() => {});
    </script>
  </body></html>`,
  '/ordinary-write': `<!doctype html><html><body>
    <button id="submit-btn" onclick="fetch('/ordinary-submit',{method:'POST',body:'ok'}).then(()=>document.getElementById('done').textContent='Saved')">Submit</button>
    <div id="done">Pending</div>
  </body></html>`,
};

let server: http.Server;
let baseUrl = '';
let browser: Browser;
const recordedMutations: string[] = [];
const recordedBlockedGets: string[] = [];
const recordedDestructiveGets: string[] = [];
const pendingSlowResponses = new Set<http.ServerResponse>();

before(async () => {
  server = http.createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (request.method && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      recordedMutations.push(`${request.method} ${pathname}`);
      response.writeHead(200);
      response.end('mutated');
      return;
    }
    if (pathname === '/logout') {
      recordedDestructiveGets.push(pathname);
      response.writeHead(200);
      response.end('logged out');
      return;
    }
    if (pathname === '/redirect-logout') {
      response.writeHead(302, { location: '/logout' });
      response.end();
      return;
    }
    if (pathname === '/secret-guide.html') {
      recordedBlockedGets.push(pathname);
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<h1>Secret</h1>');
      return;
    }
    if (pathname === '/slow-hang') {
      pendingSlowResponses.add(response);
      response.on('close', () => pendingSlowResponses.delete(response));
      return;
    }
    if (pathname === '/ok.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(VALID_PNG);
      return;
    }
    if (pathname === '/redirect-home') {
      response.writeHead(302, { location: '/breakpoint-clean' });
      response.end();
      return;
    }
    const html = ROUTES[pathname];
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
  if (!address || typeof address === 'string') throw Error('Server failed to bind');
  baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await launchBrowser();
});

after(async () => {
  for (const response of pendingSlowResponses) response.destroy();
  pendingSlowResponses.clear();
  await browser?.close();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('native Playwright checks', () => {
  test('brokenImage detects settled visible broken images and excludes valid, hidden, and off-screen lazy images', async () => {
    const tab = await openTab(browser, {
      targetUrl: baseUrl,
      viewport: { w: 1280, h: 800 },
      localOnly: true,
      instructions: '',
    });
    try {
      await tab.act({ do: 'goto', path: '/images' });
      const broken = await findBrokenImages(tab.page);
      assert.equal(broken.length, 1);
      assert.equal(broken[0]!.srcPath, '/missing-hero.png');
      assert.equal(broken[0]!.alt, 'Hero product');
      assert.equal(sanitizeImageSrc('https://cdn.example.com/a/b.png?sig=secret#top'), '/a/b.png');
      assert.equal(await hasBrokenImage(tab.page, { type: 'brokenImage' }), true);
      assert.equal(await hasBrokenImage(tab.page, { type: 'brokenImage', srcIncludes: 'missing-hero.png' }), true);
      assert.equal(await hasBrokenImage(tab.page, { type: 'brokenImage', srcIncludes: 'missing-lazy.png' }), false);
      assert.equal(
        await isCheckTrue(tab.page, { type: 'brokenImage', srcIncludes: 'missing-hero.png' }, tab.logs),
        true,
      );

      await tab.act({ do: 'goto', path: '/images-clean' });
      assert.deepEqual(await findBrokenImages(tab.page), []);
      assert.equal(await hasBrokenImage(tab.page, { type: 'brokenImage' }), false);
    } finally {
      await tab.close();
    }
  });

  test('brokenImage verifies deterministically via verifyByReplay on initial load', async () => {
    const finding = {
      id: 'f-broken-img',
      label: 'F1',
      sessionId: 's1',
      testerId: 't1',
      testerName: 'Juno',
      eventId: null,
      k: 1,
      t: 1000,
      title: 'Hero image fails to load',
      severity: 'Medium' as const,
      verification: 'Verifying' as const,
      replays: { reproduced: 0, completed: 0, planned: 2 },
      runsText: '0 of 2 replays',
      triage: 'open' as const,
      sentHistory: [],
      path: '/images',
      note: 'Hero image broken',
      expected: 'Image loads',
      actual: 'Broken image shown',
      steps: ['Open /images'],
      evidence: describeEvidence([{ type: 'brokenImage', srcIncludes: '/missing-hero.png' }], [], []),
      where: null,
      viewport: { w: 1280, h: 800 },
      screenshot: null,
      box: null,
      repro: {
        actions: [{ do: 'goto' as const, path: '/images' }],
        checks: [{ type: 'brokenImage' as const, srcIncludes: '/missing-hero.png' }],
      },
      verificationNote: null,
      mapNodeId: null,
      createdAt: Date.now(),
    };
    const verified = await verifyByReplay((options) => openTab(browser, options), {
      finding,
      targetUrl: baseUrl,
      localOnly: true,
      instructions: '',
      actions: finding.repro.actions,
      onProgress: () => {},
      signal: new AbortController().signal,
    });
    assert.equal(verified.verification, 'Verified');
    assert.equal(verified.replays.reproduced, 2);
    assert.match(finding.evidence[0]!, /failed to load/);
  });

  test('consoleError filter surfaces actionable framework errors and suppresses resource/extension noise', () => {
    const entries = [
      { level: 'warn' as const, message: 'Deprecated API' },
      { level: 'error' as const, message: 'Failed to load resource: the server responded with a status of 404' },
      { level: 'error' as const, message: 'Failed to load resource: net::ERR_BLOCKED_BY_CLIENT' },
      { level: 'error' as const, message: 'ResizeObserver loop completed with undelivered notifications.' },
      { level: 'error' as const, message: 'ERROR RuntimeError: NG0100: Expression changed at id 12345' },
      { level: 'error' as const, message: 'ERROR RuntimeError: NG0100: Expression changed at id 99999' },
      { level: 'error' as const, message: 'Uncaught TypeError: Cannot read properties of undefined' },
    ];
    assert.equal(isActionableConsoleError(entries[1]!), false);
    const actionable = findActionableConsoleErrors(entries);
    assert.equal(actionable.length, 2);
    assert.equal(actionable[0]!.isUncaught, false);
    assert.equal(actionable[1]!.isUncaught, true);

    const tracker = new SymptomTracker();
    const first = tracker.observeDetailed({
      stepNumber: 1,
      toolName: 'open',
      succeeded: true,
      target: '/',
      detail: '',
      path: '/',
      snapshot: '- button "Buy"',
      activity: { network: [], console: [entries[4]!] },
    });
    assert.match(first.advice, /console error/);
    // Duplicate normalized console error on the same route must not spam again.
    const second = tracker.observeDetailed({
      stepNumber: 2,
      toolName: 'click',
      succeeded: true,
      target: 'Buy',
      detail: '',
      path: '/',
      snapshot: '- button "Buy"',
      activity: { network: [], console: [entries[5]!] },
    });
    assert.equal(second.advice, '');
  });

  test('horizontalOverflow distinguishes real page overflow from intentional overflow-x scroll containers', async () => {
    const tab = await openTab(browser, {
      targetUrl: baseUrl,
      viewport: { w: 390, h: 844 },
      localOnly: true,
      instructions: '',
    });
    try {
      await tab.act({ do: 'goto', path: '/overflow-intentional' });
      assert.equal(await scrollsSideways(tab.page), false);
      await tab.act({ do: 'goto', path: '/overflow-broken' });
      assert.equal(await scrollsSideways(tab.page), true);
    } finally {
      await tab.close();
    }
  });

  test('obstructedControls detects persistent fixed-bar obstruction and ignores scrollable, modal, toast, and collapsed controls', async () => {
    const tab = await openTab(browser, {
      targetUrl: baseUrl,
      viewport: { w: 390, h: 640 },
      localOnly: true,
      instructions: '',
    });
    try {
      await tab.act({ do: 'goto', path: '/obstructed-real' });
      await tab.page.evaluate(() => window.scrollTo(0, 120));
      const blocked = await findObstructedControls(tab.page);
      assert.equal(blocked.length, 1);
      assert.equal(blocked[0]!.name, 'Continue');
      assert.equal(blocked[0]!.coveredBy, 'div.sticky-bar');
      // Exact scroll position must be restored after inspection.
      assert.equal(await tab.page.evaluate(() => window.scrollY), 120);

      await tab.act({ do: 'goto', path: '/obstructed-scrollable' });
      assert.deepEqual(await findObstructedControls(tab.page), []);

      await tab.act({ do: 'goto', path: '/obstructed-legitimate' });
      assert.deepEqual(await findObstructedControls(tab.page), []);
    } finally {
      await tab.close();
    }
  });

  test('breakpointProbe checks width-1/exact/width+1 in an isolated context without disturbing active page and preserves exact viewport in report_bug & exports', async () => {
    const tab = await openTab(browser, {
      targetUrl: baseUrl,
      viewport: { w: 1280, h: 800 },
      localOnly: true,
      instructions: '',
    });
    try {
      await tab.act({ do: 'goto', path: '/breakpoint-bug' });
      await tab.page.fill('#draft', 'user-in-progress');
      const breakpoints = await extractCssBreakpoints(tab.page, 1280);
      assert.deepEqual(breakpoints, [768]);
      assert.deepEqual(
        buildCandidateWidths(breakpoints, 1280).map((item) => item.width),
        [767, 768, 769],
      );

      const isolatedBase = { targetUrl: baseUrl, localOnly: true, instructions: '' };
      const issues = await probeRouteBreakpoints({
        openTarget: (options) => openTab(browser, options),
        baseTabOptions: isolatedBase,
        routePath: '/breakpoint-bug',
        breakpoints,
        currentViewport: { w: 1280, h: 800 },
        baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
      });
      assert.equal(issues.length, 1);
      assert.deepEqual(issues[0]!.viewport, { w: 767, h: 800 });
      assert.deepEqual(issues[0]!.check, { type: 'horizontalOverflow' });
      // Active page viewport and form state remain completely undisturbed.
      assert.deepEqual(tab.page.viewportSize(), { width: 1280, height: 800 });
      assert.equal(await tab.page.inputValue('#draft'), 'user-in-progress');

      // Clean responsive route produces zero issues.
      const cleanIssues = await probeRouteBreakpoints({
        openTarget: (options) => openTab(browser, options),
        baseTabOptions: isolatedBase,
        routePath: '/breakpoint-clean',
        breakpoints: [768, 992],
        currentViewport: { w: 1280, h: 800 },
        baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
      });
      assert.deepEqual(cleanIssues, []);

      // Redirected route aborts cleanly with zero issues.
      const redirectedIssues = await probeRouteBreakpoints({
        openTarget: (options) => openTab(browser, options),
        baseTabOptions: isolatedBase,
        routePath: '/redirect-home',
        breakpoints: [768],
        currentViewport: { w: 1280, h: 800 },
        baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
      });
      assert.deepEqual(redirectedIssues, []);

      // BugReporter validates custom breakpoint viewport in isolation and preserves exact viewport for replay & export.
      const storeDir = mkdtempSync(join(tmpdir(), 'probe-native-checks-'));
      const store = new Store(storeDir, () => {});
      try {
        const tester: Tester = {
          id: 't-resp',
          index: 0,
          name: 'Juno',
          role: 'Responsive',
          strategy: 'responsive',
          viewport: 'desktop',
          w: 1280,
          h: 800,
          modelLabel: 'Test',
          status: 'running',
          statusReason: null,
          clockMs: 1000,
          clockAt: Date.now(),
          now: '',
          usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
          hasFrames: false,
        };
        const session: SessionSummary = {
          id: 's-bp',
          projectId: 'p1',
          projectName: 'Demo',
          name: 'Demo',
          targetUrl: baseUrl,
          instructions: '',
          createdAt: Date.now(),
          endedAt: null,
          endReason: null,
          modelRef: 'test',
          modelLabel: 'Test',
          billing: 'local',
          budgetUsd: 1,
          maxMinutes: 5,
          strategies: ['responsive'],
          viewports: ['desktop'],
          testers: [tester],
          bugCount: 0,
        };
        store.saveSession(session);
        const history = new StepHistory();
        history.addAction(0, { do: 'goto', path: '/breakpoint-bug' });
        history.events.push({
          id: 'ev0',
          testerId: tester.id,
          k: 0,
          t: 0,
          kind: 'act',
          verb: 'open',
          target: '/breakpoint-bug',
          detail: '',
          ok: true,
          url: baseUrl + '/breakpoint-bug',
          path: '/breakpoint-bug',
          box: null,
          pointer: null,
          screenshot: null,
          tool: { name: 'open', input: {}, result: '', durationMs: 10 },
          findingId: null,
          mapNodeId: null,
        });

        const reporter = new BugReporter({
          session,
          tester,
          store,
          tab,
          history,
          plannedReplays: 2,
          openTarget: (options) => openTab(browser, options),
          isolatedTabOptions: () => isolatedBase,
        });
        const accepted = await reporter.accept(
          {
            from_step: 0,
            steps: ['Open /breakpoint-bug at 767x800'],
            actual: 'Panel overflows horizontally at 767x800',
            expected: 'Page fits within viewport width',
            checks: [{ type: 'horizontalOverflow' }],
            title: 'Breakpoint panel overflows at 767px',
            severity: 'Medium',
            viewport: { w: 767, h: 800 },
          },
          1,
          '/breakpoint-bug',
        );
        assert.deepEqual(accepted.finding.viewport, { w: 767, h: 800 });
        assert.deepEqual(tab.page.viewportSize(), { width: 1280, height: 800 });

        const verified = await verifyByReplay((options) => openTab(browser, options), {
          finding: accepted.finding,
          targetUrl: baseUrl,
          localOnly: true,
          instructions: '',
          actions: accepted.actions,
          onProgress: () => {},
          signal: new AbortController().signal,
        });
        assert.equal(verified.verification, 'Verified');
        assert.equal(verified.replays.reproduced, 2);

        const md = exportFindings([verified], 'Markdown', () => session);
        const stub = exportFindings([verified], 'Playwright stub', () => session);
        const exportedJson = JSON.parse(exportFindings([verified], 'JSON', () => session)) as Array<{
          viewport: { w: number; h: number };
        }>;
        assert.match(md, /Viewport: 767 × 800/);
        assert.match(stub, /setViewportSize\(\{ width: 767, height: 800 \}\)/);
        assert.deepEqual(exportedJson[0]!.viewport, { w: 767, h: 800 });
      } finally {
        store.close();
        rmSync(storeDir, { recursive: true, force: true });
      }
    } finally {
      await tab.close();
    }
  });

  test('breakpointProbe enforces read-only HTTP isolation, ScopeGuard blockedPaths, destructive path refusal, and immediate timeout/abort cleanup', async () => {
    recordedMutations.length = 0;
    recordedBlockedGets.length = 0;
    const isolatedBase = {
      targetUrl: baseUrl,
      localOnly: true,
      instructions: '',
      blockedPaths: ['/secret-guide.html'],
    };

    // 1. Mutating page (POST, DELETE, sendBeacon, blocked path subrequest): zero mutations & zero blocked hits reach server.
    const issues = await probeRouteBreakpoints({
      openTarget: (options) => openTab(browser, options),
      baseTabOptions: isolatedBase,
      routePath: '/breakpoint-mutating',
      breakpoints: [768],
      currentViewport: { w: 1280, h: 800 },
      baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
    });
    assert.equal(issues.length, 1);
    assert.deepEqual(issues[0]!.viewport, { w: 767, h: 800 });
    assert.deepEqual(recordedMutations, []);
    assert.deepEqual(recordedBlockedGets, []);

    // 2. Destructive paths and blocked paths are refused before ever calling openTarget.
    let openCalls = 0;
    const countingOpen = async (options: Parameters<typeof openTab>[1]) => {
      openCalls++;
      return openTab(browser, options);
    };
    for (const unsafeRoute of ['/logout', '/account/delete', '/secret-guide.html']) {
      const skipped = await probeRouteBreakpoints({
        openTarget: countingOpen,
        baseTabOptions: isolatedBase,
        routePath: unsafeRoute,
        breakpoints: [768],
        currentViewport: { w: 1280, h: 800 },
        baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
      });
      assert.deepEqual(skipped, []);
    }
    assert.equal(openCalls, 0);

    // 3. Hard deadline interrupts hanging navigation quickly and closes the tab cleanly.
    let closedTabs = 0;
    const trackingOpen = async (options: Parameters<typeof openTab>[1]) => {
      const opened = await openTab(browser, options);
      const originalClose = opened.close;
      return {
        ...opened,
        close: async () => {
          closedTabs++;
          await originalClose();
        },
      };
    };
    const startedTimeout = Date.now();
    const timedOut = await probeRouteBreakpoints({
      openTarget: trackingOpen,
      baseTabOptions: isolatedBase,
      routePath: '/slow-hang',
      breakpoints: [768],
      currentViewport: { w: 1280, h: 800 },
      baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
      timeoutMs: 350,
    });
    assert.deepEqual(timedOut, []);
    assert.ok(Date.now() - startedTimeout < 2000, 'Expected hard deadline to abort hanging goto quickly');
    assert.ok(closedTabs >= 1);

    // 4. External AbortSignal (pause/cancel) aborts slow openTarget immediately and closes late-resolving tabs.
    let lateClosed = false;
    const abortController = new AbortController();
    setTimeout(() => abortController.abort(), 60);
    const startedAbort = Date.now();
    const aborted = await probeRouteBreakpoints({
      openTarget: async (options) => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        const opened = await openTab(browser, options);
        return {
          ...opened,
          close: async () => {
            lateClosed = true;
            await opened.close();
          },
        };
      },
      baseTabOptions: isolatedBase,
      routePath: '/breakpoint-clean',
      breakpoints: [768],
      currentViewport: { w: 1280, h: 800 },
      baseline: { hasHorizontalOverflow: false, obstructedNames: new Set(), brokenImagePaths: new Set() },
      signal: abortController.signal,
    });
    assert.deepEqual(aborted, []);
    assert.ok(Date.now() - startedAbort < 1500);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(lateClosed, true);
  });

  test('custom report_bug viewport never launches secondary Electron/Android targets and refuses mutating actions or non-layout checks', async () => {
    const tab = await openTab(browser, {
      targetUrl: baseUrl,
      viewport: { w: 1280, h: 800 },
      localOnly: true,
      instructions: '',
    });
    const storeDir = mkdtempSync(join(tmpdir(), 'probe-native-guard-'));
    const store = new Store(storeDir, () => {});
    try {
      await tab.act({ do: 'goto', path: '/breakpoint-bug' });
      const tester: Tester = {
        id: 't-guard',
        index: 0,
        name: 'Juno',
        role: 'Responsive',
        strategy: 'responsive',
        viewport: 'desktop',
        w: 1280,
        h: 800,
        modelLabel: 'Test',
        status: 'running',
        statusReason: null,
        clockMs: 1000,
        clockAt: Date.now(),
        now: '',
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
        hasFrames: false,
      };
      const baseSession: SessionSummary = {
        id: 's-guard',
        projectId: 'p1',
        projectName: 'Demo',
        name: 'Demo',
        targetUrl: baseUrl,
        instructions: '',
        blockedPaths: ['/secret-guide.html'],
        createdAt: Date.now(),
        endedAt: null,
        endReason: null,
        modelRef: 'test',
        modelLabel: 'Test',
        billing: 'local',
        budgetUsd: 1,
        maxMinutes: 5,
        strategies: ['responsive'],
        viewports: ['desktop'],
        testers: [tester],
        bugCount: 0,
      };
      store.saveSession(baseSession);

      let secondaryOpenCalls = 0;
      const guardedOpen = async (options: Parameters<typeof openTab>[1]) => {
        secondaryOpenCalls++;
        return openTab(browser, options);
      };

      // 1. Mutating action (click/fill) with custom viewport is refused before opening any secondary tab.
      const historyWithClick = new StepHistory();
      historyWithClick.addAction(0, { do: 'goto', path: '/breakpoint-bug' });
      historyWithClick.addAction(1, { do: 'fill', target: { css: '#draft' }, value: 'x' });
      historyWithClick.events.push({
        id: 'ev-click-0',
        testerId: tester.id,
        k: 0,
        t: 0,
        kind: 'act',
        verb: 'open',
        target: '/breakpoint-bug',
        detail: '',
        ok: true,
        url: baseUrl + '/breakpoint-bug',
        path: '/breakpoint-bug',
        box: null,
        pointer: null,
        screenshot: null,
        tool: { name: 'open', input: {}, result: '', durationMs: 10 },
        findingId: null,
        mapNodeId: null,
      });
      const webReporter = new BugReporter({
        session: baseSession,
        tester,
        store,
        tab,
        history: historyWithClick,
        plannedReplays: 1,
        openTarget: guardedOpen,
        isolatedTabOptions: () => ({ targetUrl: baseUrl, localOnly: true, instructions: '' }),
      });
      await assert.rejects(
        () =>
          webReporter.accept(
            {
              from_step: 0,
              steps: ['Open /breakpoint-bug', 'Fill draft'],
              actual: 'Overflows at 767px',
              expected: 'Fits at 767px',
              checks: [{ type: 'horizontalOverflow' }],
              title: 'Mutating custom viewport test',
              severity: 'Medium',
              viewport: { w: 767, h: 800 },
            },
            2,
            '/breakpoint-bug',
          ),
        /read-only navigation steps/i,
      );
      assert.equal(secondaryOpenCalls, 0);

      // 2. Non-layout check with custom viewport is refused before opening any secondary tab.
      const gotoOnlyHistory = new StepHistory();
      gotoOnlyHistory.addAction(0, { do: 'goto', path: '/breakpoint-bug' });
      gotoOnlyHistory.events.push(historyWithClick.events[0]!);
      const gotoReporter = new BugReporter({
        session: baseSession,
        tester,
        store,
        tab,
        history: gotoOnlyHistory,
        plannedReplays: 1,
        openTarget: guardedOpen,
        isolatedTabOptions: () => ({ targetUrl: baseUrl, localOnly: true, instructions: '' }),
      });
      await assert.rejects(
        () =>
          gotoReporter.accept(
            {
              from_step: 0,
              steps: ['Open /breakpoint-bug'],
              actual: 'Text shown',
              expected: 'Text absent',
              checks: [{ type: 'textVisible', text: 'Breakpoint panel' }],
              title: 'Non-layout custom viewport test',
              severity: 'Medium',
              viewport: { w: 767, h: 800 },
            },
            1,
            '/breakpoint-bug',
          ),
        /only supports visual\/layout checks/i,
      );
      assert.equal(secondaryOpenCalls, 0);

      // 3. Electron and Android targets ignore custom viewport and never invoke openTarget.
      const electronSession: SessionSummary = { ...baseSession, id: 's-elec', targetUrl: 'electron:///tmp/fake-app' };
      const androidSession: SessionSummary = {
        ...baseSession,
        id: 's-andr',
        android: { packageName: 'com.example.app', digest: 'abc', signer: 'dev' },
      };
      store.saveSession(electronSession);
      store.saveSession(androidSession);
      for (const nonWebSession of [electronSession, androidSession]) {
        const reporter = new BugReporter({
          session: nonWebSession,
          tester,
          store,
          tab,
          history: gotoOnlyHistory,
          plannedReplays: 1,
          openTarget: guardedOpen,
          isolatedTabOptions: () => ({ targetUrl: nonWebSession.targetUrl, localOnly: true, instructions: '' }),
        });
        await assert.rejects(() =>
          reporter.accept(
            {
              from_step: 0,
              steps: ['Open'],
              actual: 'Overflow',
              expected: 'No overflow',
              checks: [{ type: 'horizontalOverflow' }],
              title: 'Non-web target ignores custom viewport',
              severity: 'Low',
              viewport: { w: 767, h: 800 },
            },
            1,
            '/breakpoint-bug',
          ),
        );
      }
      assert.equal(secondaryOpenCalls, 0);
    } finally {
      store.close();
      rmSync(storeDir, { recursive: true, force: true });
      await tab.close();
    }
  });

  test('custom viewport readOnly provenance persists through replays and rechecks without writes, longerRepro, or destructive redirects, while ordinary replays remain unaffected', async () => {
    recordedMutations.length = 0;
    recordedBlockedGets.length = 0;
    recordedDestructiveGets.length = 0;

    const tab = await openTab(browser, {
      targetUrl: baseUrl,
      viewport: { w: 1280, h: 800 },
      localOnly: true,
      instructions: '',
      blockedPaths: ['/secret-guide.html'],
    });
    const storeDir = mkdtempSync(join(tmpdir(), 'probe-readonly-replay-'));
    const store = new Store(storeDir, () => {});
    try {
      await tab.act({ do: 'goto', path: '/breakpoint-mutating' });
      // Clear mutations caused by the active tester's normal browse; everything below must stay strictly read-only.
      recordedMutations.length = 0;
      recordedBlockedGets.length = 0;
      recordedDestructiveGets.length = 0;

      const tester: Tester = {
        id: 't-ro-replay',
        index: 0,
        name: 'Juno',
        role: 'Responsive',
        strategy: 'responsive',
        viewport: 'desktop',
        w: 1280,
        h: 800,
        modelLabel: 'Test',
        status: 'running',
        statusReason: null,
        clockMs: 1000,
        clockAt: Date.now(),
        now: '',
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
        hasFrames: false,
      };
      const session: SessionSummary = {
        id: 's-ro-replay',
        projectId: 'p1',
        projectName: 'Demo',
        name: 'Demo',
        targetUrl: baseUrl,
        instructions: '',
        blockedPaths: ['/secret-guide.html'],
        createdAt: Date.now(),
        endedAt: null,
        endReason: null,
        modelRef: 'test',
        modelLabel: 'Test',
        billing: 'local',
        budgetUsd: 1,
        maxMinutes: 5,
        strategies: ['responsive'],
        viewports: ['desktop'],
        testers: [tester],
        bugCount: 0,
      };
      store.saveSession(session);

      // Include an earlier write step BEFORE from_step=2 so findLongerRepro would normally build a write setup.
      const history = new StepHistory();
      history.addAction(0, { do: 'goto', path: '/ordinary-write' });
      history.addAction(1, { do: 'click', target: { role: 'button', name: 'Submit' } });
      history.addAction(2, { do: 'goto', path: '/breakpoint-mutating' });
      history.events.push(
        {
          id: 'ev-0',
          testerId: tester.id,
          k: 0,
          t: 0,
          kind: 'act',
          verb: 'open',
          target: '/ordinary-write',
          detail: '',
          ok: true,
          url: baseUrl + '/ordinary-write',
          path: '/ordinary-write',
          box: null,
          pointer: null,
          screenshot: null,
          tool: { name: 'open', input: {}, result: '', durationMs: 10 },
          findingId: null,
          mapNodeId: null,
        },
        {
          id: 'ev-1',
          testerId: tester.id,
          k: 1,
          t: 100,
          kind: 'act',
          verb: 'click',
          target: 'Submit',
          detail: '',
          ok: true,
          url: baseUrl + '/ordinary-write',
          path: '/ordinary-write',
          box: null,
          pointer: null,
          screenshot: null,
          tool: { name: 'click', input: {}, result: '', durationMs: 10 },
          findingId: null,
          mapNodeId: null,
        },
        {
          id: 'ev-2',
          testerId: tester.id,
          k: 2,
          t: 200,
          kind: 'act',
          verb: 'open',
          target: '/breakpoint-mutating',
          detail: '',
          ok: true,
          url: baseUrl + '/breakpoint-mutating',
          path: '/breakpoint-mutating',
          box: null,
          pointer: null,
          screenshot: null,
          tool: { name: 'open', input: {}, result: '', durationMs: 10 },
          findingId: null,
          mapNodeId: null,
        },
      );

      const reporter = new BugReporter({
        session,
        tester,
        store,
        tab,
        history,
        plannedReplays: 2,
        openTarget: (options) => openTab(browser, options),
        isolatedTabOptions: () => ({
          targetUrl: baseUrl,
          localOnly: true,
          instructions: '',
          blockedPaths: ['/secret-guide.html'],
        }),
      });
      const accepted = await reporter.accept(
        {
          from_step: 2,
          steps: ['Open /breakpoint-mutating at 767x800'],
          actual: 'Panel overflows at 767px',
          expected: 'Panel fits viewport width',
          checks: [{ type: 'horizontalOverflow' }],
          title: 'Breakpoint overflow on mutating route',
          severity: 'Medium',
          viewport: { w: 767, h: 800 },
        },
        3,
        '/breakpoint-mutating',
      );
      assert.equal(accepted.finding.repro.readOnly, true);
      assert.equal(accepted.longerRepro, undefined);
      assert.deepEqual(accepted.finding.viewport, { w: 767, h: 800 });
      assert.deepEqual(recordedMutations, []);
      assert.deepEqual(recordedDestructiveGets, []);
      assert.deepEqual(recordedBlockedGets, []);

      // Persist finding in SQLite store and run initial verification replays.
      accepted.finding.label = 'F1';
      store.saveNewFinding(accepted.finding);
      const verified = await verifyByReplay((options) => openTab(browser, options), {
        finding: accepted.finding,
        targetUrl: baseUrl,
        localOnly: true,
        instructions: '',
        blockedPaths: ['/secret-guide.html'],
        actions: accepted.actions,
        onProgress: () => {},
        signal: new AbortController().signal,
      });
      assert.equal(verified.verification, 'Verified');
      assert.equal(verified.replays.reproduced, 2);
      assert.deepEqual(verified.viewport, { w: 767, h: 800 });
      assert.deepEqual(recordedMutations, []);
      assert.deepEqual(recordedDestructiveGets, []);
      assert.deepEqual(recordedBlockedGets, []);

      // Simulate subsequent recheck (finding.verify / regression.run) from persisted store copy.
      const reloaded = store.get('findings', verified.id);
      assert.equal(reloaded.repro.readOnly, true);
      reloaded.replays = { planned: 2, completed: 0, reproduced: 0 };
      reloaded.verification = 'Verifying';
      const rechecked = await verifyByReplay((options) => openTab(browser, options), {
        finding: reloaded,
        targetUrl: baseUrl,
        localOnly: true,
        instructions: '',
        blockedPaths: ['/secret-guide.html'],
        actions: reloaded.repro.actions,
        onProgress: () => {},
        signal: new AbortController().signal,
      });
      assert.equal(rechecked.verification, 'Verified');
      assert.equal(rechecked.replays.reproduced, 2);
      assert.deepEqual(rechecked.viewport, { w: 767, h: 800 });
      assert.deepEqual(recordedMutations, []);
      assert.deepEqual(recordedDestructiveGets, []);
      assert.deepEqual(recordedBlockedGets, []);

      // Destructive redirect during read-only replay is also blocked before reaching /logout.
      const redirectFinding = {
        ...reloaded,
        id: 'f-ro-redirect',
        replays: { planned: 1, completed: 0, reproduced: 0 },
        verification: 'Verifying' as const,
        repro: {
          actions: [{ do: 'goto' as const, path: '/redirect-logout' }],
          checks: [{ type: 'horizontalOverflow' as const }],
          readOnly: true as const,
        },
      };
      await verifyByReplay((options) => openTab(browser, options), {
        finding: redirectFinding,
        targetUrl: baseUrl,
        localOnly: true,
        instructions: '',
        actions: redirectFinding.repro.actions,
        onProgress: () => {},
        signal: new AbortController().signal,
      });
      assert.deepEqual(recordedDestructiveGets, []);

      // Read-only finding with tampered mutating action is blocked before opening any tab.
      let tamperedOpenCalls = 0;
      const tamperedFinding = {
        ...reloaded,
        id: 'f-ro-tampered',
        replays: { planned: 1, completed: 0, reproduced: 0 },
        verification: 'Verifying' as const,
        repro: {
          actions: [
            { do: 'goto' as const, path: '/ordinary-write' },
            { do: 'click' as const, target: { role: 'button', name: 'Submit' } },
          ],
          checks: [{ type: 'horizontalOverflow' as const }],
          readOnly: true as const,
        },
      };
      const tampered = await verifyByReplay(
        async (options) => {
          tamperedOpenCalls++;
          return openTab(browser, options);
        },
        {
          finding: tamperedFinding,
          targetUrl: baseUrl,
          localOnly: true,
          instructions: '',
          actions: tamperedFinding.repro.actions,
          onProgress: () => {},
          signal: new AbortController().signal,
        },
      );
      assert.equal(tampered.verification, 'Replay blocked');
      assert.equal(tamperedOpenCalls, 0);
      assert.deepEqual(recordedMutations, []);

      // Ordinary (non-readOnly / legacy) finding with real POST submission remains completely unaffected.
      const ordinaryFinding = {
        ...reloaded,
        id: 'f-ordinary-post',
        viewport: { w: 1280, h: 800 },
        replays: { planned: 2, completed: 0, reproduced: 0 },
        verification: 'Verifying' as const,
        repro: {
          actions: [
            { do: 'goto' as const, path: '/ordinary-write' },
            { do: 'click' as const, target: { role: 'button', name: 'Submit' } },
          ],
          checks: [{ type: 'textVisible' as const, text: 'Saved' }],
        },
      };
      const ordinaryVerified = await verifyByReplay((options) => openTab(browser, options), {
        finding: ordinaryFinding,
        targetUrl: baseUrl,
        localOnly: true,
        instructions: '',
        actions: ordinaryFinding.repro.actions,
        onProgress: () => {},
        signal: new AbortController().signal,
      });
      assert.equal(ordinaryVerified.verification, 'Verified');
      assert.equal(ordinaryVerified.replays.reproduced, 2);
      assert.deepEqual(recordedMutations, ['POST /ordinary-submit', 'POST /ordinary-submit']);
    } finally {
      store.close();
      rmSync(storeDir, { recursive: true, force: true });
      await tab.close();
    }
  });
});
