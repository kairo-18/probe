// Run after pnpm build:site.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const browser = await chromium.launch(existsSync(chromium.executablePath()) ? {} : { channel: 'chrome' });
try {
  await Promise.all([checkTour(1440), checkTour(390)]);
} finally {
  await browser.close();
}

async function checkTour(width) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    reducedMotion: width === 390 ? 'reduce' : 'no-preference',
  });
  page.setDefaultTimeout(12000);
  await page.route('https://api.github.com/repos/kairo-18/probe/releases/latest', (route) =>
    route.fulfill({
      json: {
        tag_name: 'v1.2.3',
        html_url: 'https://github.com/kairo-18/probe/releases/tag/v1.2.3',
        assets: ['-arm64.dmg', '-x64.dmg', '-x64.exe'].map((suffix) => ({
          name: 'Probe' + suffix,
          browser_download_url: 'https://example.org/Probe' + suffix,
        })),
      },
    }),
  );
  await page.goto(new URL('../../../site/index.html', import.meta.url).href);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('[data-release-version]').filter({ hasText: 'v1.2.3' }).waitFor();
  assert.match(await page.locator('[data-release-link]').getAttribute('href'), /releases\/tag\/v1\.2\.3$/);
  await page.getByRole('link', { name: 'Download Probe' }).click();
  await page.waitForURL(/download\.html$/);
  await page.locator('[data-release-version]').filter({ hasText: 'v1.2.3' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.match(await page.getByRole('link', { name: 'Apple silicon' }).getAttribute('href'), /-arm64.dmg$/);
  assert.match(await page.getByRole('link', { name: 'Intel' }).getAttribute('href'), /-x64.dmg$/);
  assert.match(await page.getByRole('link', { name: /Windows installer/ }).getAttribute('href'), /-x64.exe$/);
  await page.goBack();
  await page.locator('figure').scrollIntoViewIfNeeded();
  const app = page.frameLocator('iframe');
  await app.locator('#view-tab-live[aria-selected=true]').waitFor();
  if (width === 390) await page.getByText('Play tour').click();
  else await page.locator('.camera.zoom .cursor.double').waitFor();
  await app.getByRole('button', { name: 'All testers', pressed: true }).waitFor();
  await app.locator('#view-panel button[aria-label="Pause"]').waitFor();
  await page.getByText('Pause tour').click();
  await app.locator('#view-panel button[aria-label="Play"]').waitFor();
  await page.getByText('Play tour').click();
  await app.locator('#view-tab-findings[aria-selected=true]').waitFor();
  await app.getByText('Double-clicking Pay creates two bookings', { exact: true }).first().waitFor();
  await page.getByText('Restart tour').click();
  await app.locator('#view-tab-live[aria-selected=true]').waitFor();
  await app.locator('#view-tab-map').click();
  assert.ok(await page.getByText('Restart tour').isVisible());
}
