import assert from 'node:assert/strict';
import test from 'node:test';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { readSeededBugs, startSampleApp } from '../../../eval/seeded-bugs.ts';

test('Market defects are independent across buggy, single-fix and clean variants', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const bugs = await readSeededBugs('market');
  const variants: ('all' | string[])[] = [[], ...bugs.map((bug) => [bug.id]), 'all'];
  for (const fixed of variants) {
    const app = await startSampleApp('market', fixed);
    t.after(() => app.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(3000);
    const repaired = (id: string) => fixed === 'all' || fixed.includes(id);
    await page.goto(app.url);
    await page.getByLabel('Quantity').fill('2');
    await page.getByRole('button', { name: 'Apply SAVE10' }).click();
    assert.equal(await page.locator('output').innerText(), repaired('M1') ? 'Total $36' : 'Total $38');
    await page.getByRole('link', { name: 'Checkout' }).click();
    await page.getByLabel('Postal code').fill('123');
    await page.getByText('Review order').click();
    assert.equal(new URL(page.url()).pathname, repaired('M2') ? '/checkout' : '/review');
    await page.goto(app.url + '/checkout');
    await page.getByLabel('Postal code').fill('12345');
    await page.getByText('Review order').click();
    await page.goBack();
    assert.equal(await page.getByLabel('Postal code').inputValue(), repaired('M3') ? '12345' : '');
    await page.goto(app.url + '/orders');
    await page.getByText('Pending only').click();
    await page.getByText('Next page').click();
    await page.getByText('Page 2').waitFor();
    assert.equal(
      await page.getByRole('list').innerText(),
      repaired('M4') ? 'Order 103 — Pending' : 'Order 102 — Shipped',
    );
    await page.close();
  }
});
