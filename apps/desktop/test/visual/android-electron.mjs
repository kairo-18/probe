/**
 * The desktop app itself on a real emulator: the bundled engine starts the device worker from Electron.
 *   PROBE_ANDROID=1 node test/visual/android-electron.mjs <directory from fixtures/android/build.ts>
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = fileURLToPath(new URL('../..', import.meta.url));
const fixtures = process.argv[2];
if (!fixtures || process.env.PROBE_ANDROID !== '1') throw Error('Set PROBE_ANDROID=1 and pass the fixture directory.');

execFileSync('pnpm', ['build'], { cwd: root, stdio: 'ignore' });
const dataDir = mkdtempSync(join(tmpdir(), 'probe-android-electron-'));
const app = await electron.launch({
  executablePath: createRequire(import.meta.url)('electron'),
  args: [root, '--user-data-dir=' + join(dataDir, 'electron')],
  env: { ...process.env, PROBE_DATA_DIR: join(dataDir, 'probe'), PROBE_ANDROID_NODE: process.execPath },
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(300_000);
  await page.getByRole('button', { name: 'Android app, preview' }).click();
  await page.getByRole('button', { name: 'Written steps' }).click();
  await page.getByLabel('APK path').fill(join(fixtures, 'fixture-broken.apk'));
  await page.getByLabel('Control to tap in step 1').fill('id/add');
  await page.getByLabel('Control to read').fill('id/items');
  await page.getByLabel('Exact text it should show').fill('Items: 1');
  await page.getByRole('button', { name: /^Run check/ }).click();
  await page.getByText('Run complete').first().waitFor();
  await page.keyboard.press('3');
  // A narrow window shows the list first.
  await page.getByText('Unexpected text on id/items').first().click();
  const bug = page.getByRole('article', { name: 'Bug' });
  await bug.getByText(/^Verified, (\d) of \1 replays$/).waitFor({ timeout: 10_000 });
  await bug.getByText('Items: 2', { exact: true }).waitFor();
  console.log('ok');
} finally {
  const picture = join(tmpdir(), 'probe-android-electron.png');
  await app.windows()[0]?.screenshot({ path: picture });
  console.log('Last screen in ' + picture);
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
}
