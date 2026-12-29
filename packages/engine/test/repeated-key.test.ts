import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { setup } from './helpers.ts';

const PAGE = `<h1>Shop</h1>
  <a href="#a">Home</a><a href="#b">Cart</a>
  <label>Email<input></label>
  <button aria-label="Close banner">x</button>
  <button id="trap" onfocus="out.textContent = 'focus is stuck'">Subscribe</button>
  <p id="out">fine</p>
  <button onfocus="location.href = '/next'">Leaves</button>
  <button>Never reached</button>`;

async function serveShop(t: TestContext) {
  const site = createServer((request, response) => {
    // Never answered: the page always has a request in flight.
    if (request.url === '/poll') return;
    response.setHeader('content-type', 'text/html');
    const isPolling = request.url === '/polling';
    response.end(
      request.url === '/next' ? '<h1>Next</h1>' : PAGE + (isPolling ? `<script>fetch('/poll')</script>` : ''),
    );
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  return 'http://127.0.0.1:' + (site.address() as { port: number }).port;
}

test('a repeated key is one step that lists where focus went, and its bug replays', async (t) => {
  const url = await serveShop(t);
  const results: Record<string, string> = {};
  const { input, rpc, done } = await setup(t, async (call) => {
    results.open = await call('open', { url: '/' });
    results.tab = await call('press_key', { key: 'Tab', times: 5 });
    results.report = await call('report_bug', {
      title: 'Subscribe traps keyboard focus',
      severity: 'High',
      expected: 'Focus moves on.',
      actual: 'Focus is stuck.',
      steps: ['Open the shop', 'Press Tab five times'],
      from_step: Number(/Step (\d+)/.exec(results.open)![1]),
      checks: [{ type: 'textVisible', text: 'focus is stuck' }],
    });
    results.enter = await call('press_key', { key: 'Enter', times: 3 });
    results.shiftEnter = await call('press_key', { key: 'Shift+Enter', times: 3 });
    results.enterShift = await call('press_key', { key: 'Enter+Shift', times: 3 });
    results.back = await call('press_key', { key: 'Shift+Tab', times: 2 });
    results.once = await call('press_key', { key: 'Tab' });
    await call('open', { url: '/' });
    results.until = await call('press_key', { key: 'Tab', until: 'close banner' });
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);

  const path = 'link "Home" > link "Cart" > textbox "Email" > button "Close banner" > button "Subscribe"';
  assert.ok(results.tab!.includes('Focus went to: ' + path), results.tab);
  assert.ok(results.tab!.indexOf('<untrusted') < results.tab!.indexOf('Focus went to'), 'page text stays untrusted');
  assert.match(results.back!, /Focus went to: button "Close banner" > textbox "Email"/);
  for (const refused of [results.enter!, results.shiftEnter!, results.enterShift!])
    assert.match(refused, /ERROR[\s\S]*cannot be repeated/);
  assert.doesNotMatch(results.once!, /Focus went to/);

  assert.match(results.until!, /Focus went to: link "Home" > link "Cart" > textbox "Email" > button "Close banner"\n/);
  assert.equal(session.events.findLast((event) => event.tool.name === 'press_key')!.detail, 'Tab × 4');

  const step = session.events.find((event) => event.tool.name === 'press_key')!;
  assert.equal(step.detail, 'Tab × 5');
  assert.equal(session.findings[0]?.verification, 'Verified', results.report);
  assert.deepEqual(session.findings[0].repro.actions.at(-1), { do: 'press', key: 'Tab', times: 5 });
});

test('a repeated key stops when it leaves the page, and is not held up by an open request', async (t) => {
  const url = await serveShop(t);
  const results: string[] = [];
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/polling' });
    results.push(await call('press_key', { key: 'Tab', times: 4 }));
    results.push(await call('press_key', { key: 'Tab', times: 20 }));
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const [stayed, left] = session.events.filter((event) => event.tool.name === 'press_key');
  assert.match(results[0]!, /Focus went to: (?:[^>\n]+ > ){3}[^>\n]+/);
  assert.ok(stayed!.tool.durationMs < 4 * 300 + 1800 + 1500, `${stayed!.tool.durationMs} ms`);
  assert.equal(left!.path, '/next');
  assert.doesNotMatch(results[1]!, /Never reached/);
});

test('the review counts every press of a repeated Tab', async (t) => {
  const url = await serveShop(t);
  const { input, rpc, done } = await setup(t, async (call) => {
    for (const times of [3, 4, 5, 3, 4, 5]) {
      await call('open', { url: '/' });
      await call('press_key', { key: 'Tab', times });
    }
    // The first finish is answered with what nobody tried yet.
    await call('finish');
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const note = session.review!.find(({ kind }) => kind === 'keyboard');
  assert.match(note?.text ?? '', /\(24\) only pressed Tab/);
});
