import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { ScopeGuard } from '../src/browser/scope-guard.ts';
import { retryNetworkFailure } from '../src/safety/network-retry.ts';

test('a lost connection does not break the page, and no form is sent twice', async (t) => {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    const request = `${req.method} ${req.url}`;
    requests.push(request);
    const isFirst = requests.filter((earlier) => earlier === request).length === 1;
    if (req.url !== '/' && isFirst) return req.socket.destroy();
    res.writeHead(200, { 'Content-Type': req.url === '/' ? 'text/html' : 'text/javascript' });
    res.end(req.url === '/' ? '<h1>Shop</h1><script src=/app.js></script>' : 'document.title = "Loaded"');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing port');
  const origin = 'http://127.0.0.1:' + address.port;
  const browser = await launchBrowser();
  t.after(async () => {
    await browser.close();
    server.closeAllConnections();
    server.close();
  });

  const context = await browser.newContext();
  const page = await context.newPage();
  await new ScopeGuard(origin, true).install(context, page);
  await page.goto(origin);
  assert.equal(await page.title(), 'Loaded');
  const sendForm = () =>
    fetch('/order?note=getaddrinfo%20ENOTFOUND&code=ENOTFOUND', { method: 'POST' }).then(String, () => 'failed');
  assert.equal(await page.evaluate(sendForm), 'failed');
  const formRequests = requests.filter((request) => request.startsWith('POST'));
  assert.equal(formRequests.length, 1);
});

test('failed lookups are repeated, refusals are not', async () => {
  let attempts = 0;
  const failWith = (message: string, times: number) => async () => {
    if (++attempts <= times) throw Error(message);
    return 'done';
  };
  assert.equal(await retryNetworkFailure(false, failWith('getaddrinfo ENOTFOUND app.test', 2)), 'done');
  attempts = 0;
  await assert.rejects(retryNetworkFailure(true, failWith('getaddrinfo ENOTFOUND app.test', 9)), /ENOTFOUND/);
  assert.equal(attempts, 3);
  attempts = 0;
  await assert.rejects(retryNetworkFailure(true, failWith('socket hang up', 9), Date.now() + 50), /hang up/);
  assert.equal(attempts, 1);
  attempts = 0;
  const lostForm = 'socket hang up\nCall log:\n  - POST http://app.test/getaddrinfo ENOTFOUND';
  await assert.rejects(retryNetworkFailure(false, failWith(lostForm, 9)), /hang up/);
  assert.equal(attempts, 1);
  attempts = 0;
  await assert.rejects(retryNetworkFailure(true, failWith('Blocked outside target origin', 9)), /Blocked/);
  assert.equal(attempts, 1);
});
