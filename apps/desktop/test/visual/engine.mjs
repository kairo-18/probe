/**
 * The UI against the real engine, with a scripted harness instead of a model and the Skerry fixture as target.
 * Launches from New session, watches live frames, steers, pauses, replays recorded frames, triages, exports.
 *   node test/visual/engine.mjs          screenshots in test/visual/out/engine/
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { startSkerry } from '../../../../fixtures/skerry/server.mjs';
import { startEngine } from '../../../../packages/engine/src/engine/start-engine.ts';
import { createScriptedHarness } from '../../../../packages/engine/src/testing/scripted-harness.ts';

const root = fileURLToPath(new URL('../..', import.meta.url)),
  out = fileURLToPath(new URL('./out/engine/', import.meta.url));
mkdirSync(out, { recursive: true });
const dataDir = mkdtempSync(join(tmpdir(), 'probe-ui-'));
const refOf = (text, re) => {
  const line = text.split('\n').find((l) => re.test(l));
  const ref = /\[?ref=((?:f\d+)?e\d+)/.exec(line ?? '')?.[1];
  if (!ref) throw Error('No ref for ' + re + ' in\n' + text.slice(0, 1500));
  return ref;
};
let hold = Promise.withResolvers();
const script = async (...a) => {
  try {
    return await steps(...a);
  } catch (e) {
    console.log('script:', e.message.slice(0, 1500));
    throw e;
  }
};
const steps = async (call, opts, message) => {
  if (message.startsWith('Continue')) {
    await call('note', { text: 'Resumed. ' + (message.includes('ferry') ? 'I will look at the ferry times.' : '') });
    hold.resolve();
    await sleep(600);
    await call('finish');
    return;
  }
  await call('note', { text: 'I start with managing a booking.' }).catch(() => {});
  const first = await call('open', { url: '/manage' });
  const from = Number(/step (\d+)/i.exec(first)?.[1] ?? 1);
  let page = await call('read_page');
  await call('type', { ref: refOf(page, /textbox "Booking/), value: 'ZZ-00000' });
  page = await call('read_page');
  await call('type', { ref: refOf(page, /textbox "Surname/), value: 'Lindqvist' });
  page = await call('read_page');
  await call('click', { ref: refOf(page, /button "Find/i) });
  await sleep(500);
  const said = await call('report_bug', {
    title: 'Unknown booking reference shows a blank page',
    severity: 'Critical',
    expected: 'A message says the booking was not found.',
    actual: 'Nothing is rendered.',
    steps: ['Open /manage', 'Enter ZZ-00000', 'Click Find booking'],
    note: 'Nothing rendered',
    from_step: from,
    checks: [{ type: 'blankPage' }],
  }).catch((e) => 'refused: ' + e.message);
  console.log('report_bug:', said.slice(0, 160).replaceAll('\n', ' '));
  await new Promise((r) => opts.signal.addEventListener('abort', r));
};

let app = await startSkerry({ port: 0 });
let engine = await startEngine({ dataDir, harnesses: [createScriptedHarness(script)] });
await build({ root, logLevel: 'warn' });
const web = await preview({ root, logLevel: 'warn', preview: { port: 0, host: '127.0.0.1' } });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }),
  errors = [];
page.setDefaultTimeout(5_000);
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
const shot = (n) => page.screenshot({ path: out + n + '.png' });
const lit = (sel) =>
  page.waitForFunction((s) => {
    const c = document.querySelector(s);
    return c && c.width > 300 && getComputedStyle(c).visibility === 'visible';
  }, sel);
try {
  await page.goto(
    web.resolvedUrls.local[0] + '?fresh&engine=' + encodeURIComponent(engine.url) + '&token=' + engine.token,
  );
  await page.getByText('Find what breaks.').waitFor();
  await page.getByText('Testers use').waitFor();
  await page.getByRole('button', { name: 'URL only' }).click();
  await page.getByLabel('Application URL').fill('https://example.com');
  await page.getByLabel('Testing instructions').fill('Look up a booking. Try odd references.');
  await page.getByText('Advanced settings').click();
  await page.getByRole('slider', { name: 'Testers' }).fill('2');
  await page.keyboard.press('Meta+Enter');
  await page.getByRole('alert').waitFor();
  console.log('refused public URL:', await page.getByRole('alert').textContent());
  await page.getByLabel('Application URL').fill(app.url);
  await sleep(400);
  await shot('1-new');
  await page.keyboard.press('Meta+Enter');
  await page.getByText('launched against').waitFor();
  await lit('canvas[data-live]');
  await page.getByText('Critical bug found').waitFor();
  await shot('2-live');
  await page.keyboard.press('g');
  await sleep(500);
  await shot('3-grid');
  await page.keyboard.press('g');
  await page.locator('aside').getByText('Find booking').first().click();
  await sleep(400);
  await shot('4-pinned');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Pause all' }).click();
  await page.getByRole('button', { name: 'Resume all' }).waitFor();
  await page.getByLabel(/^Message/).fill('Look at the ferry times');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByText('waiting for this step to end').waitFor();
  await page.getByRole('button', { name: 'Resume all' }).click();
  await hold.promise;
  await page.getByText('Finished').first().waitFor();
  await page.keyboard.press('3');
  await page.getByText(/^Verified, \d of \d/).waitFor({ timeout: 30_000 });
  await sleep(300);
  await shot('5-findings');
  await page.keyboard.press('e');
  await page.getByRole('button', { name: 'Copy Markdown' }).waitFor();
  await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('##'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('a');
  await page.getByText('Every bug has been reviewed.').waitFor();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Accept', exact: true }).waitFor();
  await page.keyboard.press('r');
  await lit('canvas[data-frames]');
  await sleep(800);
  await page.keyboard.press(' ');
  await shot('6-replay');
  await page.getByRole('tab', { name: 'Tool call' }).click();
  await page.getByRole('tab', { name: 'Network' }).click();
  await sleep(200);
  await shot('7-replay-network');
  await page.keyboard.press('4');
  await page.locator('[data-map] button').first().waitFor();
  await shot('8-map');
  await page.keyboard.press(',');
  await sleep(200);
  await page.getByRole('tab', { name: 'Appearance' }).click();
  await page.getByRole('button', { name: 'Light' }).click();
  await sleep(200);
  await shot('9-settings');
  assert.equal((await engine.rpc('app.bootstrap', {})).settings.theme, 'light');
  await engine.close();
  await page.getByText('Reconnecting').waitFor();
  engine = await startEngine({
    dataDir,
    harnesses: [createScriptedHarness(script)],
    port: Number(new URL(engine.url).port),
    token: engine.token,
  });
  await page.getByText('Reconnecting').waitFor({ state: 'detached', timeout: 8000 });
  await page.keyboard.press('3');
  await page.locator('article h2').waitFor();
  console.log('reconnected after an engine restart');

  // The same address, with the bugs fixed. A replay may only call it gone after running every step.
  await app.close();
  app = await startSkerry({ port: Number(new URL(app.url).port), fixed: 'all' });
  await page.getByRole('button', { name: /^Accepted/ }).click();
  if (!(await page.locator('article h2').count())) await page.getByRole('button', { name: /^Open/ }).click();
  await page.getByRole('button', { name: 'Check fix' }).click();
  await page.getByText('Every replay ran the original steps').waitFor({ timeout: 30_000 });
  await shot('10-fixed');
  await page.getByRole('button', { name: /^All bugs/ }).click();
  await page.getByRole('button', { name: /^Gone 1/ }).click();
  await page.getByRole('button', { name: /Unknown booking reference/ }).waitFor();
  console.log('a fixed bug is recognised');
  assert.deepEqual(
    errors.filter((e) => !/400|404|500|ERR_CONNECTION|WebSocket/.test(e)),
    [],
  );
  console.log('ok');
} catch (e) {
  await shot('failed');
  console.log(errors.join('\n'));
  throw e;
} finally {
  await browser.close();
  await web.close();
  await engine.close();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
}
process.exit(0);
