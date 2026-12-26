import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeAbandonedProfiles } from '../src/browser/temporary-profile.ts';
import { VisibleBrowser } from '../src/browser/visible-browser.ts';
import { SignInWindow } from '../src/sign-in/sign-in-window.ts';

const HEADLESS = ['--headless=new'];
const findOwnProfiles = () => readdirSync(tmpdir()).filter((name) => name.startsWith(`probe-sign-in-${process.pid}-`));

test('a cancelled or closed browser leaves no process and no profile', async () => {
  const cancellation = new AbortController();
  const opening = VisibleBrowser.open('about:blank', cancellation.signal, HEADLESS);
  while (!findOwnProfiles().length) await new Promise((resolve) => setTimeout(resolve, 5));
  cancellation.abort();
  await assert.rejects(opening, { name: 'AbortError' });
  assert.deepEqual(findOwnProfiles(), []);

  const browser = await VisibleBrowser.open('about:blank', new AbortController().signal, HEADLESS);
  assert.equal(findOwnProfiles().length, 1);
  await browser.close();
  await browser.closed;
  assert.deepEqual(findOwnProfiles(), []);
});

test('only profiles of a Probe that is gone are removed', async (t) => {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  const abandoned = mkdtempSync(join(tmpdir(), `probe-sign-in-${child.pid}-`));
  const inUse = mkdtempSync(join(tmpdir(), `probe-sign-in-${process.ppid}-`));
  t.after(() => rmSync(inUse, { recursive: true, force: true }));
  mkdirSync(join(abandoned, 'Default'));
  removeAbandonedProfiles();
  assert.ok(!existsSync(abandoned));
  assert.ok(existsSync(inUse));
});

test("saving does not run the app through its service worker, and skips a tab on the app's sign-in page", async (t) => {
  const worker = `self.addEventListener('install', () => skipWaiting());
    self.addEventListener('activate', (event) => event.waitUntil(clients.claim()));
    self.addEventListener('fetch', (event) => new URL(event.request.url).pathname === '/' && event.respondWith(
      new Response('<script>localStorage.ranAgain = "yes"</script>', { headers: { 'Content-Type': 'text/html' } })));`;
  const signInPage = '<input type=password>';
  const home = `<h1>Orders</h1><script>localStorage.theme = 'dark';
    navigator.serviceWorker.register('/worker.js');
    navigator.serviceWorker.ready.then(() => document.title = 'Ready')</script>`;
  const server = createServer((req, res) => {
    const isWorker = req.url === '/worker.js';
    res.writeHead(200, { 'Content-Type': isWorker ? 'text/javascript' : 'text/html' });
    res.end(isWorker ? worker : req.url === '/login' ? signInPage : home);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing port');
  const url = `http://127.0.0.1:${address.port}/`;
  const browser = await VisibleBrowser.open(url, new AbortController().signal, HEADLESS);
  t.after(async () => {
    await browser.close();
    server.closeAllConnections();
    server.close();
  });

  const context = (await browser.connect()).contexts()[0]!;
  await context.pages()[0]!.waitForFunction(() => document.title === 'Ready');
  await (await context.newPage()).goto(url + 'login');

  const { path, state } = await new SignInWindow(browser, url).readSignIn();
  assert.equal(path, '/');
  assert.deepEqual(state.origins[0]?.localStorage, [{ name: 'theme', value: 'dark' }]);
});
