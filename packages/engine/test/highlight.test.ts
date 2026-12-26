import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openTab } from '../src/browser/browser-tab.ts';
import { locate, measureBox } from '../src/browser/elements.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { prepareToolCall } from '../src/tester/tools/prepare-tool-call.ts';
import { startSkerry } from './helpers.ts';

test('after a click that shifts the layout, the element can be measured where it is now', async (t) => {
  const site = await startSkerry({ port: 0 });
  const browser = await launchBrowser();
  t.after(() => Promise.all([browser.close(), site.close()]));
  const tab = await openTab(browser, {
    targetUrl: site.url,
    viewport: { w: 1280, h: 800 },
    localOnly: true,
    instructions: '',
  });
  await tab.act({ do: 'goto', path: '/' });
  await tab.page.getByLabel('Depart').fill('2027-03-29');
  const snapshot = await tab.page.locator('body').ariaSnapshot({ mode: 'ai' });
  const ref = snapshot.match(/button "Find sailings" \[ref=(\w+)\]/)![1]!;
  const a = await prepareToolCall(tab, 'click', { ref }, { snapshot, instructions: '', targetUrl: site.url });
  await tab.act(a.action!, a.element);
  const real = await measureBox(tab.page.getByRole('button', { name: 'Find sailings' }));
  const target = (a.action as { target: Parameters<typeof locate>[1] }).target;
  assert.notDeepEqual(real, a.box);
  assert.deepEqual((await measureBox(a.element!)) ?? (await measureBox(locate(tab.page, target))), real);
});
