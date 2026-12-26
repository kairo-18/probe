import assert from 'node:assert/strict';
import { test } from 'node:test';
import { box, launchBrowser, locate, openTab } from '../src/browser.ts';
import { actionFor } from '../src/tools.ts';
import { startSkerry } from './helpers.ts';

test('after a click that shifts the layout, the element can be measured where it is now', async (t) => {
  const site = await startSkerry({ port: 0 });
  const browser = await launchBrowser();
  t.after(() => Promise.all([browser.close(), site.close()]));
  const tab = await openTab(browser, site.url, { w: 1280, h: 800 }, true, '');
  await tab.act({ do: 'goto', path: '/' });
  await tab.page.getByLabel('Depart').fill('2027-03-29');
  const snapshot = await tab.page.locator('body').ariaSnapshot({ mode: 'ai' });
  const ref = snapshot.match(/button "Find sailings" \[ref=(\w+)\]/)![1]!;
  const a = await actionFor(tab, 'click', { ref }, snapshot, '', site.url);
  await tab.act(a.action!, a.el);
  const real = await box(tab.page.getByRole('button', { name: 'Find sailings' }));
  const target = (a.action as { target: Parameters<typeof locate>[1] }).target;
  assert.notDeepEqual(real, a.box);
  assert.deepEqual((await box(a.el!)) ?? (await box(locate(tab.page, target))), real);
});
