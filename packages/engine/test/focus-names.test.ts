import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import type { Finding, ReplayAction } from '@probe/contract';
import { openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { verifyByReplay } from '../src/findings/replay-verification.ts';

type KeyPress = Extract<ReplayAction, { do: 'press' }>;
const VIEWPORT = { w: 1280, h: 800 };

async function servePage(t: TestContext, html: string) {
  const site = createServer((_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(html);
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  return 'http://127.0.0.1:' + (site.address() as { port: number }).port;
}

async function openPage(t: TestContext, html: string) {
  const targetUrl = await servePage(t, html);
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const tab = await openTab(browser, { targetUrl, viewport: VIEWPORT, localOnly: true, instructions: '' });
  await tab.act({ do: 'goto', path: '/' });
  const press = async (until: string, key = 'Tab') => (await tab.act({ do: 'press', key, times: 8, until }))!;
  return { tab, press };
}

test('until goes on past a focusable box to the control inside it', async (t) => {
  const { tab, press } = await openPage(
    t,
    `<div tabindex="0"><button id="buy" onclick="out.textContent = 'bought'">Buy now</button></div><p id="out"></p>
    <div tabindex="0"><a id="article" href="#read">Read article</a><p>Summary</p></div>
    <div id="host"><button id="slotted">Slotted</button></div>
    <script>host.attachShadow({ mode: 'open' }).innerHTML = '<div tabindex="0"><slot></slot></div>'</script>`,
  );
  for (const [name, id] of [
    ['Buy now', 'buy'],
    ['Read article', 'article'],
    ['Slotted', 'slotted'],
  ] as const) {
    const { missedControl, focusPath } = await press(name);
    assert.equal(missedControl, null, `${name}: ${focusPath.join(' > ')}`);
    assert.equal(await tab.page.evaluate(() => document.activeElement!.id), id);
    assert.equal(focusPath.filter((listed) => listed.includes(name)).length, 1, focusPath.join(' > '));
  }
  await tab.page.locator('#buy').press('Enter');
  assert.equal(await tab.page.locator('#out').textContent(), 'bought');
});

test('the name of an element without a role is the text that the page snapshot shows', async (t) => {
  const { press } = await openPage(
    t,
    `<div tabindex="0"><span hidden>Draft</span> Settings</div>
    <div tabindex="0"><span style="display: none">Old</span><style>.x { color: red }</style>Profile</div>
    <div tabindex="0"><span aria-hidden="true">★</span> Favourites: <b>3</b></div>
    <div tabindex="0"><h3>Orders</h3><p hidden>none</p></div>`,
  );
  for (const name of ['Settings', 'Profile', 'Favourites: 3', 'Orders']) {
    const { missedControl, focusPath } = await press(name);
    assert.equal(missedControl, null, `${name}: ${focusPath.join(' > ')}`);
  }
});

test('the active option is looked up in the component that has focus', async (t) => {
  const { tab, press } = await openPage(
    t,
    `<div id="from"></div><div id="to"></div><script>for (const host of [from, to]) {
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = '<input role="combobox"><ul role="listbox"><li role="option" id="o0">Oslo</li><li role="option" id="o1">Bergen</li></ul>';
      let active = -1; const input = root.querySelector('input');
      input.onkeydown = (event) => { if (event.key === 'ArrowDown') input.setAttribute('aria-activedescendant', 'o' + (active = Math.min(1, active + 1))); };
    }</script>`,
  );
  for (const host of ['#from', '#to']) {
    await tab.page.locator(host + ' input').focus();
    assert.deepEqual((await press('Bergen', 'ArrowDown')).focusPath, ['option "Oslo"', 'option "Bergen"'], host);
  }
});

async function replay(t: TestContext, html: string, actions: ReplayAction[]) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const checks = [{ type: 'textVisible', text: 'WARNING' }];
  const replays = { planned: 1, completed: 0, reproduced: 0 };
  const finding = { viewport: VIEWPORT, replays, repro: { actions, checks } } as unknown as Finding;
  const { signal } = new AbortController();
  const targetUrl = await servePage(t, html);
  return verifyByReplay((options) => openTab(browser, options), {
    finding,
    targetUrl,
    localOnly: true,
    instructions: '',
    actions,
    signal,
    onProgress: () => {},
  });
}

test('a replay sees what a repeated key does on the way, as with single presses', async (t) => {
  const start: ReplayAction = { do: 'goto', path: '/' };
  const press: KeyPress = { do: 'press', key: 'Tab' };
  const page = (first: string) => `<p id="out">WARNING</p><button onfocus="out.textContent = '${first}'">One</button>
    <button>Two</button><button onfocus="out.textContent = 'WARNING'">Three</button>`;
  for (const actions of [
    [start, press, press, press],
    [start, { ...press, times: 3 }],
  ]) {
    const { verification, verificationNote } = await replay(t, page('fine'), actions);
    assert.equal(verification, 'Verified', verificationNote ?? '');
  }
  const unchanged = await replay(t, page('WARNING'), [start, { ...press, times: 3 }]);
  assert.equal(unchanged.verification, 'Not verified', 'a warning that never goes away proves nothing');
});

test('a name with a secret in it is not what a replay looks for', async (t) => {
  const { tab, press } = await openPage(t, '<button>One</button><button>Use opensesame99</button>');
  tab.mask.addSecret('opensesame99');
  for (const until of ['Use [masked]', 'Use opensesame99']) {
    await tab.act({ do: 'goto', path: '/' });
    const { missedControl, recorded } = await press(until);
    assert.equal(missedControl, null);
    assert.deepEqual(recorded, { do: 'press', key: 'Tab', times: 2 });
  }
});
