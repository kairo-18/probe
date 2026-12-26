import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import type { ReplayAction } from '@probe/contract';
import { openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { setup } from './helpers.ts';

/** A dropdown the way component libraries build it: the list exists only while open. */
const PAGE = `<h1>Editor</h1>
  <label>Route<select id="route"><option value="">Not selected</option><option value="a1">Application Server 1</option>
    <option disabled>Retired Server</option></select></label>
  <label>City<select id="city"><option>Loading</option></select></label>
  <button id="target" role="combobox" aria-label="Connect to" aria-expanded="false" aria-controls="list">Choose a target</button>
  <div role="listbox" aria-label="Unrelated"><div role="option">Database 1</div></div>
  <button id="send" onclick="out.textContent = 'sent'">Send</button>
  <p id="out">nothing chosen</p>
  <script>
    setTimeout(() => city.add(new Option('Oslo')), 900);
    target.onclick = () => {
      const isOpen = target.getAttribute('aria-expanded') === 'true';
      target.setAttribute('aria-expanded', String(!isOpen));
      if (isOpen) return document.getElementById('list').remove();
      const list = document.createElement('div');
      list.id = 'list';
      list.setAttribute('role', 'listbox');
      for (const name of ['Load Balancer 1', 'Database 1', 'Delete all targets', 'Twin', 'Twin']) {
        const option = document.createElement('div');
        option.setAttribute('role', 'option');
        option.textContent = name;
        option.onclick = () => {
          out.textContent = 'Connected to ' + name;
          target.click();
        };
        list.append(option);
      }
      document.body.append(list);
    };
  </script>`;

async function serveEditor(t: TestContext) {
  const site = createServer((_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(PAGE);
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  return 'http://127.0.0.1:' + (site.address() as { port: number }).port;
}

async function openEditor(t: TestContext) {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const targetUrl = await serveEditor(t);
  const viewport = { w: 1280, h: 800 };
  const tab = await openTab(browser, { targetUrl, viewport, localOnly: true, instructions: '' });
  await tab.act({ do: 'goto', path: '/' });
  const select = (css: string, value: string) => tab.act({ do: 'select', target: { css }, value });
  const readText = (css: string) => tab.page.locator(css).textContent();
  return { tab, select, readText };
}

test('chooses from a native select by label or value, also when options load late', async (t) => {
  const { tab, select } = await openEditor(t);
  await select('#city', 'Oslo');
  assert.equal(await tab.page.locator('#city').inputValue(), 'Oslo');
  await select('#route', 'Application Server 1');
  assert.equal(await tab.page.locator('#route').inputValue(), 'a1');
  await select('#route', '');
  await select('#route', 'a1');
  assert.equal(await tab.page.locator('#route').inputValue(), 'a1');
});

test('a missing or disabled option is refused at once, naming what exists', async (t) => {
  const { select } = await openEditor(t);
  const startedAt = Date.now();
  await assert.rejects(select('#route', 'Load Balancer 1'), {
    message: 'No option "Load Balancer 1". Options: Not selected | Application Server 1 | Retired Server',
  });
  await assert.rejects(select('#route', 'Retired Server'), /"Retired Server" is disabled/);
  assert.ok(Date.now() - startedAt < 1500, `${Date.now() - startedAt} ms`);
});

test('chooses from a custom dropdown, in its own list only', async (t) => {
  const { tab, select, readText } = await openEditor(t);
  await select('#target', 'Database 1');
  assert.equal(await readText('#out'), 'Connected to Database 1');

  await assert.rejects(select('#target', 'Cache 1'), /No option "Cache 1"\. Options: Load Balancer 1 \| Database 1/);
  assert.equal(await tab.page.locator('#target').getAttribute('aria-expanded'), 'true', 'stays open to choose from');
  await select('#target', 'Load Balancer 1');
  assert.equal(await readText('#out'), 'Connected to Load Balancer 1', 'an open list is not closed first');

  await assert.rejects(select('#target', 'Twin'), /2 options are called "Twin"/);
  await assert.rejects(select('#target', 'Delete all targets'), /Destructive control blocked/);
  await assert.rejects(select('#send', 'Database 1'), /Not a dropdown/);
  assert.equal(await readText('#out'), 'Connected to Load Balancer 1', 'other buttons are not clicked');
});

test('a bug behind a custom dropdown replays', async (t) => {
  const url = await serveEditor(t);
  const { input, rpc, done } = await setup(t, async (call) => {
    const page = await call('open', { url: '/' });
    const ref = /combobox "Connect to".*?ref=(\w+)/.exec(page)![1];
    await call('select_option', { ref, value: 'Load Balancer 1' });
    await call('report_bug', {
      title: 'Connects to a full balancer',
      severity: 'High',
      expected: 'It is refused.',
      actual: 'It connects.',
      steps: ['Choose Load Balancer 1'],
      from_step: Number(/Step (\d+)/.exec(page)![1]),
      checks: [{ type: 'textVisible', text: 'Connected to Load Balancer 1' }],
    });
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const [finding] = session.findings;
  assert.equal(finding?.verification, 'Verified', finding?.verificationNote ?? JSON.stringify(session.events.at(-2)));
  const action = finding.repro.actions.at(-1) as Extract<ReplayAction, { do: 'select' }>;
  assert.equal(action.value, 'Load Balancer 1');
});
