import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';

test('a destructive control cannot be pressed with any spelling of Enter or Space', async (t) => {
  const site = createServer((_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<button id="delete" onclick="out.textContent = 'deleted'">Delete account</button>
      <button id="save" onclick="out.textContent = 'saved'">Save</button><p id="out">nothing</p>`);
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const targetUrl = 'http://127.0.0.1:' + (site.address() as { port: number }).port;
  const tab = await openTab(browser, { targetUrl, viewport: { w: 1280, h: 800 }, localOnly: true, instructions: '' });
  await tab.act({ do: 'goto', path: '/' });
  const readResult = () => tab.page.locator('#out').textContent();

  await tab.page.locator('#delete').focus();
  for (const key of ['Enter', 'Shift+Enter', 'Enter+Shift', 'Space+Shift', 'NumpadEnter', ' ', '\r']) {
    await assert.rejects(tab.act({ do: 'press', key }), /Destructive control blocked/, JSON.stringify(key));
    assert.equal(await readResult(), 'nothing', JSON.stringify(key));
  }
  await tab.act({ do: 'press', key: 'Tab' });
  await tab.act({ do: 'press', key: 'Enter+Shift' });
  assert.equal(await readResult(), 'saved', 'other controls still work');
});
