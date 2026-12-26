import { chromium, type Browser, type Page, type Locator as BrowserLocator, type Request } from 'playwright-core';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Box, BugCheck, ConsoleEntry, Locator, NetworkEntry, ReplayAction } from '@probe/contract';
import { scope, Mask, card, destructive } from './safety.ts';

export async function launchBrowser() {
  const options = { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false };
  return chromium.launch(options).catch(() => chromium.launch({ ...options, channel: 'chrome' }));
}

export function locate(page: Page, target: Locator) {
  if (target.role) {
    let l = page.getByRole(target.role as Parameters<Page['getByRole']>[0], {
      name: target.name,
      exact: target.exact ?? true,
    });
    if (target.nth !== undefined) l = l.nth(target.nth);
    return l;
  }
  if (!target.css || target.css.includes('>>')) throw Error('Use role and name or a CSS locator');
  const l = page.locator('css=' + target.css);
  return target.nth === undefined ? l : l.nth(target.nth);
}

export async function durable(page: Page, ref: string, snapshot: string) {
  let el = page.locator('aria-ref=' + ref);
  const snap = snapshot
    .split('\n')
    .find((l) => l.includes('[ref=' + ref + ']'))
    ?.trim();
  if (!snap) throw Error('Stale ref. Call read_page and use the full current ref.');
  const [, role, name] = snap.match(/^- (\w+)(?: "([^"]+)")?/) || [];
  // The snapshot folds a link without address into its cell: act on the link, not on the middle of the cell.
  if (role === 'cell') {
    const inner = el.locator('a,button,[onclick]');
    if ((await inner.count()) === 1) el = inner;
  }
  const info = await el.evaluate((node) => {
    const parts: string[] = [];
    for (let e: Element | null = node; e; e = e.parentElement) {
      if (e.id) {
        parts.unshift('#' + CSS.escape(e.id));
        break;
      }
      const attr = ['data-testid', 'name', 'aria-label'].find((a) => e.hasAttribute(a));
      if (attr) {
        parts.unshift(e.localName + '[' + attr + '="' + CSS.escape(e.getAttribute(attr)!) + '"]');
        break;
      }
      const parent = e.parentElement;
      parts.unshift(e.localName + (parent ? ':nth-child(' + ([...parent.children].indexOf(e) + 1) + ')' : ''));
    }
    return {
      css: parts.join(' > '),
      label: node.getAttribute('aria-label') || node.textContent?.trim().slice(0, 100) || node.getAttribute('name') || '',
    };
  });
  const target: Locator = { css: info.css };
  if (role && name && role !== 'cell' && (await locate(page, { role, name }).count()) === 1) Object.assign(target, { role, name });
  return { target, el, label: name || info.label || role || ref };
}
export async function box(el: BrowserLocator): Promise<Box | null> {
  const b = await el.boundingBox({ timeout: 500 }).catch(() => null);
  return b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null;
}
export async function covered(el: BrowserLocator) {
  return el.evaluate(
    (node) => {
      node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const b = node.getBoundingClientRect();
      const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return top && !node.contains(top) ? top.tagName.toLowerCase() + '.' + top.className : null;
    },
    undefined,
    { timeout: 700 },
  );
}

type Logs = {
  network: Pick<NetworkEntry, 'path' | 'method' | 'status'>[];
  console: Pick<ConsoleEntry, 'level' | 'message'>[];
};
function pathMatches(pattern: string, path: string) {
  const parts = path.split('/');
  const want = pattern.split('/');
  return parts.length === want.length && want.every((s, i) => s === parts[i] || (s === '*' && !!parts[i]));
}
export async function check(page: Page, c: BugCheck, logs: Logs): Promise<boolean> {
  switch (c.type) {
    case 'textAbsent':
    case 'textVisible': {
      const has = (await page.locator('body').innerText()).includes(c.text);
      return c.type === 'textVisible' ? has : !has;
    }
    case 'urlMatches': {
      if (/[(){}+|]/.test(c.pattern)) throw Error('Use a path substring or simple ^path.*$ pattern');
      const path = page.url().slice(new URL(page.url()).origin.length);
      const pat = c.pattern.replace(/^\^|\$$/g, '').replace(/\\([/?])/g, '$1');
      const pieces = pat.split('.*');
      let pos = 0;
      for (const s of pieces) {
        const idx = path.indexOf(s, pos);
        if (idx < 0) return false;
        pos = idx + s.length;
      }
      return (
        (!c.pattern.startsWith('^') || path.startsWith(pieces[0]!)) &&
        (!c.pattern.endsWith('$') || path.endsWith(pieces.at(-1)!))
      );
    }
    case 'blankPage':
      return page.evaluate(
        () => !document.body.innerText.trim() && !document.querySelector('input,button,img,canvas,video'),
      );
    case 'horizontalOverflow':
      return page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    case 'consoleError':
      return logs.console.some((e) => e.level === 'error' && e.message.includes(c.includes));
    case 'requestCount':
    case 'requestStatus': {
      const hits = logs.network.filter((e) => e.method === c.method.toUpperCase() && pathMatches(c.path, e.path));
      return c.type === 'requestCount' ? hits.length >= c.min : hits.at(-1)?.status === c.status;
    }
    case 'elementCovered':
      return !!(await covered(locate(page, c.target)).catch(() => null));
    case 'elementCount': {
      const n = await locate(page, c.target).count();
      return n >= (c.min ?? 0) && n <= (c.max ?? Infinity);
    }
    case 'elementState': {
      const el = locate(page, c.target);
      if (c.state === 'hidden') return el.isHidden();
      if (!(await el.isVisible())) return false;
      return c.state === 'visible' || (await el.isEnabled()) === (c.state === 'enabled');
    }
    case 'elementText': {
      const el = locate(page, c.target);
      if (!(await el.count())) return false;
      const value = await el.evaluate((e) =>
        e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement
          ? e.value
          : e.textContent?.trim() || '',
      );
      return (c.equals === undefined || value === c.equals) && (c.includes === undefined || value.includes(c.includes));
    }
  }
}
export async function matches(page: Page, checks: BugCheck[], logs: Logs) {
  for (const c of checks) if (!(await check(page, c, logs))) return false;
  return checks.length > 0;
}

/** "http://host/src/app.js?v=1:72:11" -> "src/app.js:72" */
export function source(raw: string) {
  const m = raw.match(/https?:\/\/[^/\s]+\/([^\s?:)]*)(?:\?[^:\s)]*)?:(\d+)/);
  return m ? (m[1] || 'page') + ':' + m[2] : raw.trim().slice(0, 120);
}
/** For a refused report: which checks fail right now, and what would hold instead. */
export async function explain(page: Page, checks: BugCheck[], logs: Logs) {
  const out: string[] = [];
  for (const c of checks) {
    if (await check(page, c, logs)) continue;
    let hint = '';
    if (c.type === 'textVisible') {
      if (logs.console.some((e) => e.message.includes(c.text))) hint = ' That text is in the console, not on the page: use {"type":"consoleError","includes":"..."}.';
      else if (await check(page, { type: 'blankPage' }, logs)) hint = ' The page is blank: use {"type":"blankPage"}.';
      else hint = ' Copy visible text exactly from read_page.';
    } else if (c.type === 'elementText') hint = ' Its text or value differs, or no single element matches.';
    else if (c.type === 'requestCount' || c.type === 'requestStatus') {
      const seen = logs.network.filter((e) => !/\.(js|css)$/.test(e.path)).slice(-5);
      hint = ' Seen since from_step: ' + (seen.map((e) => `${e.method} ${e.path} ${e.status}`).join(', ') || 'none') + '.';
    }
    out.push(`This check is false: ${JSON.stringify(c)}.${hint}`);
  }
  return out.length ? out.join('\n') + '\nFix the checks and call report_bug again.' : null;
}

type Hooks = {
  network?(data: Omit<NetworkEntry, 'id' | 'testerId' | 'k' | 't'>): void;
  console?(data: Omit<ConsoleEntry, 'id' | 'testerId' | 'k' | 't'>): void;
  saveBodies?: boolean;
  mask?: boolean;
};
export async function openTab(
  browser: Browser,
  url: string,
  viewport: { w: number; h: number },
  local: boolean,
  instructions: string,
  hooks: Hooks = {},
) {
  const origin = (await scope(url, local)).origin;
  const context = await browser.newContext({
    viewport: { width: viewport.w, height: viewport.h },
    hasTouch: viewport.w <= 768,
    serviceWorkers: 'block',
    acceptDownloads: false,
  });
  context.setDefaultTimeout(2000);
  context.setDefaultNavigationTimeout(9000);
  const page = await context.newPage();
  const mask = new Mask(hooks.mask ?? true);
  const logs: Logs = { network: [], console: [] };
  let blocked = '';
  await context.route('**/*', async (route) => {
    const req = route.request();
    try {
      const nav = req.isNavigationRequest();
      let dest = await scope(req.url(), local, nav ? origin : undefined);
      for (let i = 0; i < 10; i++) {
        const response = await route.fetch({ url: dest.href, maxRedirects: 0, timeout: 8500 });
        const location = response.headers().location;
        if (!location || ![301, 302, 303, 307, 308].includes(response.status())) {
          await route.fulfill({ response });
          return;
        }
        dest = await scope(new URL(location, dest).href, local, nav ? origin : undefined);
        if (nav) {
          await route.fulfill({
            contentType: 'text/html',
            body: '<script>location.replace(' + JSON.stringify(dest.href).replaceAll('<', '\\u003c') + ')</script>',
          });
          return;
        }
        if (req.method() !== 'GET' || dest.origin !== new URL(req.url()).origin) break;
      }
      throw Error('Redirect blocked');
    } catch (e) {
      if (req.isNavigationRequest()) blocked = String(e);
      await route.abort().catch(() => {});
    }
  });
  await context.routeWebSocket('**/*', async (ws) => {
    try {
      await scope(ws.url().replace(/^ws/, 'http'), local);
      ws.connectToServer();
    } catch {
      await ws.close().catch(() => {});
    }
  });
  context.on('page', async (popup) => {
    if (popup === page) return;
    const dest = popup.url();
    await popup.close().catch(() => {});
    if (dest.startsWith(origin + '/')) await page.goto(dest).catch(() => {});
  });
  const log = (level: ConsoleEntry['level'], message: string, source: string) => {
    const entry = { level, message: mask.text(message).slice(0, 2000), source: mask.text(source) };
    logs.console.push(entry);
    hooks.console?.(entry);
  };
  page.on('console', (m) => {
    const { url: file, lineNumber } = m.location();
    log(m.type() === 'error' ? 'error' : m.type() === 'warning' ? 'warn' : 'info', m.text(), file ? source(`${file}:${lineNumber + 1}`) : '');
  });
  page.on('pageerror', (e) => log('error', 'Uncaught ' + e.name + ': ' + e.message, source(e.stack?.split('\n').find((l) => /:\d+:\d+/.test(l)) ?? '')));
  const requests = new Map<Request, number>();
  page.on('request', (r) => requests.set(r, Date.now()));
  const record = async (r: Request) => {
    const start = requests.get(r) ?? Date.now();
    const response = await r.response();
    const data: Omit<NetworkEntry, 'id' | 'testerId' | 'k' | 't'> = {
      url: r.url(),
      path: new URL(r.url()).pathname,
      method: r.method(),
      type: r.resourceType(),
      durationMs: Date.now() - start,
      status: response?.status() ?? null,
    };
    if (hooks.saveBodies) {
      data.requestBody = mask.text(r.postData() || '').slice(0, 4000);
      if (response && /json|^text\//.test(response.headers()['content-type'] || ''))
        data.responseBody = mask.text(await response.text().catch(() => '')).slice(0, 4000);
    }
    const clean = mask.clean(data);
    logs.network.push(clean);
    hooks.network?.(clean);
  };
  const finished = (r: Request) => {
    void record(r)
      .catch(() => {})
      .finally(() => requests.delete(r));
  };
  page.on('requestfinished', finished);
  page.on('requestfailed', finished);

  async function act(action: ReplayAction, refEl?: BrowserLocator) {
    blocked = '';
    const a = action;
    let el = refEl;
    if ('target' in a && a.target && !el) {
      el = locate(page, a.target);
      if (a.target.css && a.target.role && !(await el.count())) el = locate(page, { css: a.target.css });
    }
    if (a.do === 'press' && !el && ['Enter', 'Space', ' '].includes(a.key)) {
      const active = await page.evaluate(
        () => document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || '',
      );
      if (destructive(active, instructions)) throw Error('Destructive control blocked');
    }
    if (el && ['click', 'tap', 'dblclick', 'press'].includes(a.do)) {
      const href = await el.evaluate((e) => e.closest('a')?.href);
      if (href) await scope(href, local, origin);
    }
    if (
      el &&
      destructive(
        await el.evaluate((e) => e.getAttribute('aria-label') || e.textContent || e.getAttribute('value') || ''),
        instructions,
      )
    )
      throw Error('Destructive control blocked');
    try {
      switch (a.do) {
        case 'goto':
          await page.goto((await scope(new URL(a.path, origin).href, local, origin)).href, {
            waitUntil: 'domcontentloaded',
          });
          break;
        case 'reload':
          await page.reload();
          break;
        case 'forward':
          await page.goForward();
          break;
        case 'back':
          await page.goBack();
          break;
        case 'click':
          await el!.click();
          break;
        case 'tap':
          await el!.tap();
          break;
        case 'dblclick':
          await el!.dblclick();
          break;
        case 'fill':
          if ((await el!.evaluate((e) => e.matches('input[type=password]'))) || card(a.value)) mask.values.add(a.value);
          await el!.fill(a.value);
          break;
        case 'press':
          if (el) await el.press(a.key);
          else await page.keyboard.press(a.key);
          break;
        case 'select':
          await el!.selectOption(a.value, { timeout: 500 }).catch(() => el!.selectOption({ label: a.value }));
          break;
        case 'waitFor':
          await page.getByText(a.text).first().waitFor({ state: 'visible' });
          break;
        case 'scrollTo':
          await el!.scrollIntoViewIfNeeded();
          break;
      }
      const end = Date.now() + 1800;
      do {
        await sleep(70);
      } while (requests.size && Date.now() < end);
    } catch (e) {
      // A blocked navigation explains the failure better than the error it caused.
      throw blocked ? Error(blocked) : e;
    }
    if (blocked) throw Error(blocked);
  }
  return { page, mask, logs, act, close: () => context.close().catch(() => {}) };
}
export type Tab = Awaited<ReturnType<typeof openTab>>;
