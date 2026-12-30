/**
 * The Android screens against the real engine, with a made-up device instead of an emulator.
 * The "broken" build adds two items per tap, any other build adds one.
 *   node test/visual/android-engine.mjs
 * For a real device, set PROBE_ANDROID=1 and pass the directory from fixtures/android/build.ts.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { startEngine } from '../../../../packages/engine/src/engine/start-engine.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const fixtures = process.argv[2];
if (fixtures && process.env.PROBE_ANDROID !== '1') throw Error('Set PROBE_ANDROID=1 to run on an emulator.');
const BROKEN_APK = fixtures ? join(fixtures, 'fixture-broken.apk') : '/builds/broken-debug.apk';
const fixedApk = fixtures ? join(fixtures, 'fixture-corrected.apk') : '/builds/fixed-debug.apk';
const proof = fixtures ? mkdtempSync(join(tmpdir(), 'probe-emulator-proof-')) : null;
if (proof) console.log('Evidence in ' + proof);

/** As in packages/engine/src/android/device.ts. */
const openAndroidDevice = async (apk) => {
  let count = 0;
  const node = { enabled: true, clickable: true, description: '', box: { x: 40, y: 200, w: 300, h: 120 } };
  const read = async () => ({
    nodes: [
      { ...node, id: 'dev.cart:id/add', text: 'Add' },
      { ...node, id: 'dev.cart:id/items', text: 'Items: ' + count },
    ],
  });
  return {
    build: { packageName: 'dev.cart', signer: 'signer', digest: apk },
    read,
    reset: () => {
      count = 0;
      return read();
    },
    act: async (action) => {
      if (action.kind === 'tap') count += apk === BROKEN_APK ? 2 : 1;
    },
    close: async () => {},
  };
};

const dataDir = mkdtempSync(join(tmpdir(), 'probe-android-ui-'));
const engine = await startEngine({
  dataDir,
  harnesses: [],
  openAndroidDevice: fixtures ? undefined : openAndroidDevice,
  verifyReplays: 1,
});
await build({ root, logLevel: 'warn' });
const web = await preview({ root, logLevel: 'warn', preview: { port: 0, host: '127.0.0.1' } });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(fixtures ? 300_000 : 120_000);
  const address = `?fresh&engine=${encodeURIComponent(engine.url)}&token=${engine.token}`;
  await page.goto(web.resolvedUrls.local[0] + address);
  await page.getByRole('button', { name: 'Android app, preview' }).click();
  await page.getByRole('button', { name: 'Written steps' }).click();
  await page.getByLabel('APK path').fill(BROKEN_APK);
  await page.getByLabel('Control to tap in step 1').fill('id/add');
  await page.getByLabel('Control to read').fill('id/items');
  await page.getByLabel('Exact text it should show').fill('Items: 1');
  if (proof) await page.screenshot({ path: join(proof, 'launch.png') });
  await page.getByRole('button', { name: /^Run check/ }).click();
  if (proof) {
    await page.getByText('launched against dev.probe.fixture').waitFor();
    await page.waitForFunction(
      () =>
        Array.from(document.images).some((img) => img.naturalHeight === 2400) ||
        document.querySelector('canvas[height="2400"]') !== null,
    );
    await page.screenshot({ path: join(proof, 'live.png') });
  }
  await page.getByText('Run complete').first().waitFor();
  await page.keyboard.press('3');
  const bug = page.getByRole('article', { name: 'Bug' });
  await bug.getByText('Verified, 1 of 1 replays').waitFor();
  await bug.getByText('Items: 2', { exact: true }).waitFor();

  const comparison = page.getByRole('form', { name: 'Compare another build' });
  const compare = async (apk, verdict) => {
    await comparison.getByLabel('APK path').fill(apk);
    await comparison.getByRole('button', { name: 'Replay on this build' }).click();
    await comparison.getByText(verdict).waitFor();
  };
  if (proof) {
    await page.screenshot({ path: join(proof, 'finding.png') });
    await page.keyboard.press('2');
    await bug.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () =>
        Array.from(document.images).some((img) => img.naturalHeight === 2400) ||
        document.querySelector('canvas[height="2400"]') !== null,
    );
    await page.screenshot({ path: join(proof, 'replay.png') });
    await page.keyboard.press('3');
  }
  await compare(fixedApk, 'No longer reproduces, 0 of 1 replays.');
  if (proof) {
    await comparison.getByText('No longer reproduces, 0 of 1 replays.').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(proof, 'comparison.png') });
  }
  if (!fixtures) await compare(BROKEN_APK, 'The bug still shows, 1 of 1 replays.');

  // Kept by the engine, unlike the comparison.
  await page.reload();
  await bug.getByText('Verified, 1 of 1 replays').waitFor();
  assert.equal(await comparison.getByText('The bug still shows').count(), 0);
  await page.getByRole('button', { name: 'Set up rerun' }).click();
  await page.getByText('Choose the APK again.').waitFor();
  assert.equal(await page.getByLabel('Control to tap in step 1').inputValue(), 'id/add');
  assert.equal(await page.getByLabel('Exact text it should show').inputValue(), 'Items: 1');
  if (!fixtures) {
    await page.getByLabel('APK path').fill(fixedApk);
    await page.getByRole('button', { name: /^Run check/ }).click();
    await page.getByText('launched against dev.cart').waitFor();
    await page.getByText('Run complete').first().waitFor();
    await page.keyboard.press('3');
    await page.getByText('The check passed').waitFor();
  }
  console.log('ok');
} catch (error) {
  await browser
    .contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(tmpdir(), 'probe-android-ui-failed.png') });
  throw error;
} finally {
  await browser.close();
  await web.close();
  await engine.close();
  rmSync(dataDir, { recursive: true, force: true });
}
process.exit(0);
