/** Keyboard, focus, persistence, queueing and long-session checks in a real browser, against the mock. node test/visual/behaviour.ts */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { type Page, chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { GLIDE_MS, PICTURE_HOLD_MS, RING_MS } from '../../src/lib/live-activity.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
await build({ root, logLevel: 'warn' });
const server = await preview({ root, logLevel: 'warn', preview: { port: 0, host: '127.0.0.1' } }),
  browser = await chromium.launch();
const open = async (q = '', w = 1440): Promise<Page> => {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } }),
    p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  p.on('pageerror', (e) => {
    throw e;
  });
  await p.goto(server.resolvedUrls!.local[0] + '?mock&chrome=mock&platform=mac&paused' + q);
  await p.locator('main [role=tabpanel], main form').first().waitFor();
  return p;
};
const mock = (p: Page, x: string) => p.evaluate('window.probeMock.' + x);
const active = (p: Page) =>
  p.evaluate(() => {
    const e = document.activeElement!;
    return e.getAttribute('aria-label') ?? e.textContent ?? e.tagName;
  });
const stopAll = async (page: Page) => {
  await page.getByRole('button', { name: 'Stop all' }).click();
  await page.getByRole('button', { name: 'Stop testers' }).click();
};
const view = (p: Page) => p.locator('header [aria-selected=true]').textContent();

const checks: Record<string, () => Promise<void>> = {
  async 'shortcuts work before anything has focus, and after a focused control disappears'() {
    const p = await open();
    await p.keyboard.press('3');
    assert.match((await view(p))!, /Findings/);
    await p.keyboard.press('1');
    await stopAll(p);
    await p.getByText('Session stopped').waitFor();
    await p.waitForFunction(() => document.activeElement?.tagName !== 'BODY', null, { timeout: 2000 });
    await p.keyboard.press('4');
    assert.match((await view(p))!, /Map/);
    await p.keyboard.press('N');
    await p.getByText('Find what breaks.').waitFor();
  },
  async 'palette traps focus, scrolls the choice into view and gives focus back'() {
    const p = await open();
    await p.getByRole('tab', { name: 'Replay' }).focus();
    await p.keyboard.press('Control+k');
    for (let i = 0; i < 4; i++) {
      await p.keyboard.press('Tab');
      assert.ok(await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]')));
    }
    for (let i = 0; i < 14; i++) await p.keyboard.press('ArrowDown');
    assert.ok(
      await p.evaluate(() => {
        const o = document.querySelector('[role=option][aria-selected=true]')!.getBoundingClientRect(),
          l = document.querySelector('[role=listbox]')!.getBoundingClientRect();
        return o.bottom <= l.bottom + 1 && o.top >= l.top;
      }),
    );
    await p.keyboard.press('Escape');
    await p.waitForTimeout(50);
    assert.equal(await active(p), 'Replay');
  },
  async 'tabs move with arrows from the keyboard, and leave them to Replay after a click'() {
    const p = await open();
    await p.getByRole('tab', { name: 'Live', exact: true }).focus();
    await p.keyboard.press('ArrowRight');
    assert.match((await view(p))!, /Replay/);
    await p.keyboard.press('1');
    await p.getByRole('tab', { name: 'Replay' }).click();
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('ArrowRight');
    assert.match((await view(p))!, /Replay/);
    assert.match((await p.locator('aside [aria-current=step]').textContent()) ?? '', /0:10/);
  },
  async 'a tester stopped during an action no longer shows it'() {
    const page = await open();
    const stage = page.getByRole('img', { name: /browser at/ });
    await mock(page, 'startAction(0)');
    await page.getByRole('img', { name: /is clicking Test button/ }).waitFor();
    await stopAll(page);
    await page.getByText('Session stopped').waitFor();
    await page.waitForTimeout(400);
    assert.doesNotMatch((await stage.first().getAttribute('aria-label'))!, /is clicking/);
    assert.equal(await page.locator('.press').count(), 0);
  },
  async 'a paused tester is not shown as busy'() {
    const page = await open();
    await mock(page, 'startAction(0)');
    await page.getByRole('img', { name: /is clicking Test button/ }).waitFor();
    await page.getByRole('button', { name: 'Pause Wren' }).click();
    await page.getByText('Waiting for you to resume').first().waitFor();
    const stage = page.getByRole('img', { name: /browser at/ }).first();
    assert.doesNotMatch((await stage.getAttribute('aria-label'))!, / is clicking/);
  },
  async 'reduced motion: the stage shows a step as soon as it is over'() {
    const page = await open();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const stage = page.getByRole('img', { name: /browser at/ }).first();
    for (let second = 0; second < 12; second++) {
      await mock(page, 'advance(1)');
      await page.waitForTimeout(80);
      assert.equal(await page.locator('[data-activity]').first().textContent(), 'Thinking');
      const shownAtOnce = await stage.getAttribute('aria-label');
      await page.waitForTimeout(PICTURE_HOLD_MS);
      assert.equal(await stage.getAttribute('aria-label'), shownAtOnce);
    }
  },
  async 'the ring plays once, after the pointer arrives and before the picture may change'() {
    const page = await open();
    await mock(page, 'startAction(0)');
    const ring = page.locator('.press');
    const timing = await ring.evaluate((circle) => {
      const seconds = (value: string) => Number.parseFloat(value) * 1000;
      const pointer = getComputedStyle(circle.closest('svg')!);
      return {
        glideMs: seconds(pointer.transitionDuration),
        ringStartsMs: seconds(getComputedStyle(circle).animationDelay),
        ringMs: seconds(getComputedStyle(circle).animationDuration),
      };
    });
    assert.deepEqual(timing, { glideMs: GLIDE_MS, ringStartsMs: GLIDE_MS, ringMs: RING_MS });
    assert.ok(GLIDE_MS < PICTURE_HOLD_MS);
    await ring.waitFor({ state: 'detached' });

    const testers = page.getByRole('tablist', { name: 'Testers' }).getByRole('tab');
    await testers.nth(1).click();
    await testers.nth(0).click();
    await page.getByRole('img', { name: /is clicking Test button/ }).waitFor();
    assert.equal(await ring.count(), 0, 'not again for an old action');
    await mock(page, 'startAction(0)');
    await page.waitForTimeout(100);
    assert.equal(await ring.count(), 0, 'not for the same action sent again with a masked remark');
    await mock(page, 'startAction(0, 2)');
    await ring.waitFor({ state: 'attached' });
  },
  async 'reduced motion: the pointer jumps and no ring plays'() {
    const page = await open();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mock(page, 'startAction(0)');
    const [transition, animation] = await page
      .locator('.press')
      .evaluate((circle) => [
        getComputedStyle(circle.closest('svg')!).transitionProperty,
        getComputedStyle(circle).animationName,
      ]);
    assert.deepEqual([transition, animation], ['none', 'none']);
  },
  async 'launch shortcut respects missing model'() {
    const page = await open('&state=empty');
    await page.getByRole('button', { name: 'Choose a model first' }).waitFor();
    await page.keyboard.press('Meta+Enter');
    assert.equal(await page.getByRole('alert').count(), 0);
  },
  async 'temporary console reveal respects the grid, dismissal and saved layout'() {
    const page = await open();
    const dock = page.getByRole('button', { name: 'Toggle console and network panel' });
    await page.keyboard.press('g');
    await mock(page, 'consoleError()');
    await page.waitForTimeout(150);
    assert.equal(await dock.getAttribute('aria-pressed'), 'false');
    await page.keyboard.press('g');
    await mock(page, 'consoleError()');
    await page.getByRole('tab', { name: /Console/ }).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('probe.ui') ?? '{}').dock), false);
    await dock.click();
    await mock(page, 'consoleError()');
    await page.waitForTimeout(150);
    assert.equal(await dock.getAttribute('aria-pressed'), 'false');
  },
  async 'a rerun keeps its original token range when the limit changes'() {
    const page = await open('&state=subscription');
    await page.getByRole('button', { name: /^Phone checkout/ }).click();
    await page.getByRole('button', { name: 'Set up rerun' }).click();
    await page.getByText('Advanced settings').click();
    const limit = page.getByLabel('Token limit');
    assert.equal(await limit.inputValue(), '0.25');
    await limit.fill('2');
    await limit.press('Home');
    assert.equal(await limit.inputValue(), '0.25');
  },
  async 'bulk actions include open and accepted bugs across filters'() {
    const page = await open('&late');
    await page.keyboard.press('3');
    await page.getByRole('button', { name: 'Accept', exact: true }).click();
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await page.getByLabel('Verification', { exact: true }).selectOption('Verifying');
    const bulk = page.getByRole('group', { name: 'Open and accepted bugs' });
    await bulk.getByRole('button', { name: 'Export all' }).click();
    await page.getByRole('dialog', { name: 'Export 5 bugs' }).waitFor();
    await page.keyboard.press('Escape');
    await bulk.getByRole('button', { name: 'Send all' }).click();
    await page.getByRole('dialog', { name: 'Send 5 bugs to coding agent' }).waitFor();
  },
  async 'More follows replay and dismisses on escape and export after a wide layout reset'() {
    const page = await open('&late');
    await page.keyboard.press(',');
    await page.getByRole('tab', { name: 'Appearance' }).click();
    await page.getByRole('button', { name: 'Reset panels' }).click();
    await page.keyboard.press('3');
    await page.getByRole('button', { name: /Replay from/ }).focus();
    await page.keyboard.press('Tab');
    assert.equal(await active(page), 'More');
    const more = page.getByRole('button', { name: 'More', exact: true });
    await more.click();
    const action = page.getByRole('button', { name: 'Export', exact: true });
    await action.waitFor();
    await page.keyboard.press('Escape');
    await action.waitFor({ state: 'hidden' });
    assert.ok(await page.getByRole('navigation').isVisible());
    await more.click();
    await action.click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await action.waitFor({ state: 'hidden' });
  },
  async 'session controls fit beside the sidebar and across compact windows'() {
    const page = await open('&late', 1024);
    const handle = page.getByRole('separator', { name: 'Resize timeline' });
    const timeline = page.getByLabel('Action timeline');
    const initial = (await timeline.boundingBox())!.width;
    assert.equal(await handle.getAttribute('aria-valuemax'), String(initial));
    await handle.press('ArrowRight');
    assert.equal((await timeline.boundingBox())!.width, initial - 16);
    const header = page.locator('main header');
    const fits = () => header.evaluate((element) => element.scrollWidth <= element.clientWidth);
    for (const width of [1024, 820, 480]) {
      await page.setViewportSize({ width, height: 560 });
      if (width < 1024) await page.getByRole('navigation').waitFor({ state: 'detached' });
      assert.ok(await fits(), 'header at ' + width);
      await page.getByRole('button', { name: 'Toggle timeline panel' }).click();
      if (width === 1024) continue;
      await page.getByRole('button', { name: /0:36/ }).first().click();
      await page.keyboard.press('Escape');
      const back = page.getByRole('button', { name: /Back to live/ });
      assert.ok(await back.evaluate((button) => button.getBoundingClientRect().right <= innerWidth));
      await back.click();
    }
    await mock(page, "open('probe://s1?t=91')");
    await page.getByRole('button', { name: 'Toggle inspector panel' }).click();
    await page.getByRole('button', { name: 'Compare before / after' }).click();
    const inspector = page.getByLabel('Events and inspector');
    assert.ok(
      await inspector.evaluate((panel) => {
        const recording = panel.previousElementSibling!;
        return recording.scrollHeight <= recording.clientHeight;
      }),
    );
    await page.getByRole('button', { name: 'Next bug' }).click();
    await page.getByRole('button', { name: 'Close inspector' }).click();
    await page.getByRole('button', { name: 'Compare before / after' }).waitFor();
  },
  async 'compact map inspector closes and title remains accessible'() {
    const page = await open('&late', 480);
    await page.keyboard.press('4');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page
      .getByRole('button', { name: /^Payment/ })
      .first()
      .click();
    const close = page.getByRole('button', { name: 'Close inspector' });
    await close.waitFor();
    await page.keyboard.press('Escape');
    await close.waitFor({ state: 'hidden' });
  },
  async 'verification and narrow detail navigation'() {
    const page = await open('&late', 820);
    await page.keyboard.press('3');
    await page.getByLabel('Verification', { exact: true }).waitFor();
    await page.keyboard.press('d');
    assert.equal(await page.locator('article').count(), 0);
    assert.equal(await page.locator('[aria-label=Bugs] [aria-current=true]').count(), 0);
    await page.getByLabel('Verification', { exact: true }).selectOption('Verified');
    assert.equal(await page.getByRole('button', { name: /Not verified/ }).count(), 0);
    await page
      .getByRole('button', { name: /Critical.*Verified/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Back to findings' }).click();
    await page.getByLabel('Verification', { exact: true }).waitFor();
  },
  async 'replay comparison and solo track'() {
    const page = await open('&late');
    await page.evaluate("window.probeMock.open('probe://s1?t=91')");
    await page.getByRole('button', { name: 'Compare before / after' }).click();
    assert.equal(await page.locator('.comparison [role=img]').count(), 2);
    await page.getByRole('img', { name: /^Before:/ }).waitFor();
    await page.getByRole('img', { name: /^After:/ }).waitFor();
    await page.getByRole('slider', { name: 'Playback position' }).press('Home');
    await page.getByRole('button', { name: 'Compare before / after' }).click();
    await page.getByRole('button', { name: 'Solo track' }).click();
    await page.getByRole('button', { name: 'All tracks' }).click();
  },
  async 'incomplete session opens a reviewable rerun'() {
    const page = await open('&state=zero');
    await page.getByRole('button', { name: 'Set up rerun' }).click();
    await page.getByRole('button', { name: /Launch 1 tester/ }).waitFor();
    assert.ok(await page.getByLabel('Testing instructions').inputValue());
    await page.getByText('Advanced settings').click();
    assert.equal(await page.getByLabel('Budget').inputValue(), '2.5');
    await page.getByText('$2.50', { exact: true }).first().waitFor();
  },
  async 'a rerun asks for the password again and keeps the sign-in choice'() {
    const page = await open('&late');
    const instructions = page.getByLabel('Testing instructions');
    const launch = page.getByRole('button', { name: /^Launch/ });
    const isOn = () => page.getByRole('switch', { name: 'Test as User 1' }).getAttribute('aria-checked');
    const setUpRerun = async () => {
      await stopAll(page);
      await page.keyboard.press('3');
      await page.getByRole('button', { name: 'Set up rerun' }).click();
    };
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'Sign in…' }).click();
    await page.getByRole('button', { name: 'Save sign-in' }).click();
    await page.getByText('Saved just now').waitFor();
    await instructions.fill('Log in with password hunter2');
    await launch.click();
    await setUpRerun();
    assert.equal(await instructions.inputValue(), 'Log in with password [masked]');
    assert.equal(await isOn(), 'true');
    await launch.click();
    await page.getByRole('alert').getByText('real value').waitFor();
    await instructions.fill('Check the orders');
    await page.getByRole('switch', { name: 'Test as User 1' }).click();
    await launch.click();
    await setUpRerun();
    assert.equal(await isOn(), 'false');

    await page.getByRole('switch', { name: 'Test as User 1' }).click();
    await launch.click();
    await page.getByRole('button', { name: 'Stop all' }).waitFor();
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'Remove User 1' }).click();
    await page.getByRole('button', { name: 'Sign in…' }).waitFor();
    await page.keyboard.press('1');
    await setUpRerun();
    await page
      .getByRole('group', { name: 'Sign-in', exact: true })
      .getByRole('alert')
      .getByText('that sign-in is gone')
      .waitFor();
    await page.getByRole('button', { name: 'Sign in…' }).click();
    await page.getByRole('button', { name: 'Save sign-in' }).click();
    await page.getByRole('alert').waitFor({ state: 'detached' });
  },
  async 'testers are different users at the same time, and a rerun keeps who'() {
    const page = await open('&late');
    const launch = page.getByRole('button', { name: /^Launch/ });
    const plan = page.getByRole('complementary', { name: 'Launch plan' });
    const isOn = (name: string) => page.getByRole('switch', { name: `Test as ${name}` }).getAttribute('aria-checked');
    const addUser = async (name: string) => {
      await page.getByLabel('Name of the user').fill(name);
      await page.keyboard.press('Enter');
      await page.getByText(`sign up as ${name}`).waitFor();
      await page.getByRole('button', { name: 'Save sign-in' }).click();
      await page.getByRole('switch', { name: `Test as ${name}` }).waitFor();
    };
    await page.keyboard.press('n');
    await page.getByLabel('Testing instructions').fill('Check the orders');
    for (const name of ['Admin', 'Member', 'Guest', 'Auditor']) await addUser(name);
    await launch.click();
    await page.getByRole('alert').getByText('4 users need at least 4 testers').waitFor();
    await page.waitForFunction(() => document.activeElement?.matches('[data-field=testers] input')); // where to correct it
    await page.getByRole('switch', { name: 'Test as Auditor' }).click();
    await page.getByRole('switch', { name: 'Test as Guest' }).click();
    await plan.getByText('Admin · First-time visitor').waitFor();
    await plan.getByText('Member · Edge cases').waitFor();
    await plan.getByText("--as='Admin,Member'").waitFor({ state: 'attached' });
    await launch.click();
    await page.getByRole('tab', { name: /Member · Edge cases/ }).waitFor();
    await stopAll(page);
    await page.keyboard.press('3');
    await page.getByRole('button', { name: 'Set up rerun' }).click();
    assert.deepEqual(await Promise.all(['Admin', 'Member', 'Guest', 'Auditor'].map(isOn)), [
      'true',
      'true',
      'false',
      'false',
    ]);
  },
  async 'the dock fits a short window and recovers its saved height when space returns'() {
    const page = await open('&late', 1024);
    await page.getByRole('button', { name: 'Toggle console and network panel' }).click();
    const divider = page.getByRole('separator', { name: 'Resize bottom panel' });
    await divider.press('End');
    await page.setViewportSize({ width: 1024, height: 560 });
    await page.waitForFunction(() => {
      const dock = document.querySelector('[aria-label="Resize bottom panel"]')?.nextElementSibling;
      return dock && dock.getBoundingClientRect().bottom <= innerHeight + 1;
    });
    const compact = Number(await divider.getAttribute('aria-valuenow'));
    assert.ok(compact >= 90 && compact < 420);
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.locator('[aria-label="Resize bottom panel"][aria-valuenow="420"]').waitFor();
  },
  async 'panel sizes persist, narrow windows keep the choice'() {
    const p = await open();
    const s = p.getByRole('separator', { name: 'Resize sidebar' });
    await s.focus();
    await p.keyboard.press('ArrowRight');
    assert.equal(await s.getAttribute('aria-valuenow'), '264');
    await p.keyboard.press(']');
    await p.waitForTimeout(300);
    await p.reload();
    await p.locator('nav').waitFor();
    assert.equal(Math.round((await p.locator('nav').boundingBox())!.width), 264);
    assert.equal(await p.getByText("Wren's browser").count(), 1);
    await p.keyboard.press('\\');
    await p.setViewportSize({ width: 800, height: 900 });
    await p.locator('nav').waitFor({ state: 'detached' });
    await p.setViewportSize({ width: 1300, height: 900 });
    await p.locator('nav').waitFor();
    assert.equal(await p.getByLabel('Action timeline').count(), 0, 'the hidden timeline stays hidden');
  },
  async 'a triaged bug opens under its own filter; undo restores it; counts agree'() {
    const p = await open('&late');
    await p.keyboard.press('3');
    await p.keyboard.press('d');
    await p.getByText('Dismissed. Testers').waitFor();
    assert.match((await view(p))!, /Findings5/);
    assert.ok(await p.getByText('3 testers, 5 bugs').isVisible());
    await p.keyboard.press('1');
    await p.getByRole('button', { name: /Double-clicking Pay/ }).click();
    assert.ok((await p.getByRole('button', { name: /^Dismissed/ }).getAttribute('aria-pressed')) === 'true');
    assert.equal(await p.locator('article h2').textContent(), 'Double-clicking Pay creates two bookings');
    await p.getByRole('button', { name: 'Undo' }).click();
    await p.locator('article h2', { hasText: 'Double-clicking Pay' }).waitFor();
    assert.match((await view(p))!, /Findings6/);
  },
  async 'send a tester here prefills by node kind'() {
    const p = await open('&late');
    await p.keyboard.press('4');
    await p.getByRole('button', { name: /^Continue covered/ }).click();
    await p.getByRole('button', { name: 'Send a tester here' }).click();
    assert.match(await p.getByLabel('Testing instructions').inputValue(), /^Reach the state “Continue covered”/);
    await p.getByRole('button', { name: 'Launch 1 tester' }).waitFor();
  },
  async 'map zooms at the pointer and pans'() {
    const p = await open('&late');
    await p.keyboard.press('4');
    const n = p.getByRole('button', { name: /^Payment/ }),
      a = (await n.boundingBox())!;
    const x = a.x + a.width / 2,
      y = a.y + a.height / 2;
    await p.mouse.move(x, y);
    await p.keyboard.down('Control');
    await p.mouse.wheel(0, -30);
    await p.keyboard.up('Control');
    await p.waitForTimeout(100);
    const b = (await n.boundingBox())!;
    assert.ok(b.width > a.width * 1.2);
    assert.ok(Math.abs(b.x + b.width / 2 - x) < 3);
    await p.keyboard.press('ArrowLeft');
    await p.waitForTimeout(60);
    assert.ok(Math.abs((await n.boundingBox())!.x - b.x - 60) < 2);
    await p.keyboard.press('0');
    await p.waitForTimeout(60);
    assert.ok(Math.abs((await n.boundingBox())!.x - a.x) < 2);
  },
  async 'stopping asks first, for one tester and for all'() {
    const page = await open();
    await page.getByRole('button', { name: 'Stop Wren' }).click();
    assert.equal(await active(page), 'Keep running');
    await page.keyboard.press('Enter');
    assert.equal(await page.getByText('Running', { exact: true }).count(), 3);
    await page.getByRole('button', { name: 'Stop Wren' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Stop Wren' }).click();
    await page.getByText('Stopped', { exact: true }).waitFor();
    assert.equal(await page.getByText('Running', { exact: true }).count(), 2);
    await stopAll(page);
    await page.getByRole('region', { name: 'Run result' }).getByText('Run stopped').waitFor();
    assert.equal(await page.getByLabel(/^Message/).count(), 0);
  },
  async 'a finished run says so once and leads to its findings'() {
    const page = await open('&passes=1');
    await mock(page, 'advance(400)');
    await page.getByRole('region', { name: 'Run result' }).getByRole('button', { name: 'Review findings' }).click();
    assert.match((await view(page))!, /Findings/);

    await open('&passes=1').then(async (elsewhere) => {
      await elsewhere.keyboard.press('4');
      await mock(elsewhere, 'advance(400)');
      const message = elsewhere.getByRole('status').filter({ hasText: 'Run complete · Book a crossing' });
      await message.getByRole('button', { name: 'Review findings' }).click();
      assert.match((await view(elsewhere))!, /Findings/);
    });
  },
  async 'a fix is told apart from a bug that never reproduced'() {
    const page = await open('&late');
    await page.keyboard.press('3');
    await page.getByRole('button', { name: 'Check fix' }).waitFor();
    await page.keyboard.press('s');
    await page.getByRole('dialog').getByRole('button', { name: 'Send to agent' }).click();
    await page.getByRole('button', { name: 'Check fix' }).click();
    await page.getByText('Every replay ran the original steps').waitFor();
    await page.getByRole('button', { name: /^All bugs/ }).click();
    await page.getByRole('button', { name: /^Gone 1/ }).click();
    await page.getByRole('button', { name: /Double-clicking Pay.*Gone/ }).click();
    assert.equal(await page.locator('article h2').textContent(), 'Double-clicking Pay creates two bookings');
  },
  async 'the project lists a bug of several runs once'() {
    const page = await open('&late');
    await page.getByRole('button', { name: /^All bugs/ }).click();
    const row = page.getByRole('button', { name: /Continue is hidden behind the fare bar/ });
    await row.getByText('Still there').waitFor();
    assert.equal(await row.count(), 1);
    assert.match((await row.textContent())!, /2 runs/);
  },
  async 'launch errors stay visible with the invalid input when the plan stacks below the form'() {
    const page = await open('&late', 820);
    await page.setViewportSize({ width: 820, height: 560 });
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'URL only' }).click();
    await page.getByLabel('Application URL').fill('invalid');
    const launch = page.getByRole('button', { name: /^Launch/ });
    const alert = page.getByRole('alert');
    await launch.click();
    await alert.getByText('Enter a full URL', { exact: false }).waitFor();
    await page.waitForFunction(() => document.activeElement?.matches('input[aria-invalid=true]'));
    assert.ok(await alert.evaluate((node) => node.getBoundingClientRect().bottom <= innerHeight));
    await page.getByRole('button', { name: 'New project' }).click();
    await launch.click();
    await alert.getByText('Name the new project.').waitFor();
    assert.ok(await page.getByLabel('Project name').evaluate((node) => node === document.activeElement));
    await page.keyboard.type('Ferry');
    assert.equal(await alert.count(), 0);
    await page.getByRole('button', { name: 'Sign in…' }).click();
    await alert.getByText('Enter a full URL', { exact: false }).waitFor();
    assert.ok(await page.getByLabel('App URL').evaluate((node) => node === document.activeElement));
  },
  async 'a problem in the hidden settings opens them and takes the focus'() {
    const page = await open('&late');
    await page.keyboard.press('n');
    await page.getByText('Advanced settings').click();
    for (const name of [/^Exploratory/, /^Edge cases/, /^Responsive/])
      await page.getByRole('checkbox', { name }).click();
    await page.getByText('No testers yet').waitFor();
    await page.getByText('Advanced settings').click();
    await page.getByRole('button', { name: /^Launch/ }).click();
    await page.getByRole('alert').getByText('Choose at least one strategy.').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'checkbox');
    assert.ok(await page.getByRole('checkbox', { name: /^Exploratory/ }).isVisible());
  },
  async 'a starter fills in the instructions, and is gone once there are some'() {
    const page = await open('&state=empty');
    await page.getByRole('button', { name: 'Break the forms' }).click();
    assert.match(await page.getByLabel('Testing instructions').inputValue(), /^Find every form/);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA');
    assert.equal(await page.getByRole('button', { name: 'Break the forms' }).count(), 0);
  },
  async 'the sidebar menu renames and deletes, by mouse and keyboard'() {
    const page = await open();
    await page.getByRole('button', { name: /^Phone checkout/ }).click({ button: 'right' });
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('menu').count(), 0);
    await page.getByRole('button', { name: 'Actions for Phone checkout' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.textContent === 'Rename…');
    await page.keyboard.press('ArrowUp');
    assert.equal(await active(page), 'Delete…');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByLabel('Session name').fill('Phone smoke test');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /^Phone smoke test/ }).waitFor();
    await page.getByRole('button', { name: 'Actions for Book a crossing' }).click();
    assert.equal(await page.getByRole('menuitem', { name: 'Delete…' }).count(), 0, 'not while it runs');
  },
  async 'the palette finds pages, stop, rerun and checks'() {
    const page = await open('&late');
    for (const [query, name] of [
      ['stop', 'Stop all testers'],
      ['rerun', 'Set up rerun of this session'],
      ['checks', 'Regression checks in skerry-web'],
      ['timetable', 'Page: Timetable /timetable'],
    ] as const) {
      await page.keyboard.press('Control+k');
      await page.keyboard.type(query);
      await page.getByRole('option', { name }).first().waitFor();
      if (query !== 'timetable') await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Timetable' }).waitFor();
  },
  async 'evidence leads to the recorded request, and a screenshot enlarges'() {
    const page = await open('&late');
    await page.keyboard.press('3');
    await page.getByRole('button', { name: 'Enlarge screenshot' }).click();
    await page.getByRole('dialog').getByRole('img').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await active(page), 'Enlarge screenshot');
    await page.getByRole('button', { name: /^POST \/api\/bookings 201 934 ms/ }).click();
    assert.match((await view(page))!, /Replay/);
    assert.equal(await page.getByRole('tab', { name: 'Network' }).getAttribute('aria-selected'), 'true');
  },
  async 'a message can go to every tester'() {
    const page = await open();
    await page.getByRole('group', { name: 'Send to' }).getByRole('button', { name: 'All testers' }).click();
    await page.getByLabel('Message all testers').fill('Try the back button');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await page.getByText('All testers will take this into account').waitFor();
    await page.getByRole('tab', { name: /^Otis/ }).click();
    await page.getByLabel('Action timeline').getByText('Try the back button').waitFor();
  },
  async 'custom testers keep focus on first edit, retain drafts across count changes, undo removal, and show details live'() {
    const page = await open('&late');
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'Customize testers' }).click();
    const firstName = page.getByLabel('Tester 1 name');
    await firstName.click();
    await page.keyboard.press('Meta+a');
    await page.keyboard.type('Aria');
    assert.equal(await firstName.inputValue(), 'Aria');
    await page.getByLabel('Tester 1 role').fill('Security auditor');
    await page.getByLabel('Task for Aria').fill('Test auth boundaries.');
    await page.getByLabel('Tester 3 name').fill('Quinn');
    // Lower count from 3 to 2, then raise back to 3: Quinn must be preserved.
    const countInput = page.getByLabel('Number of testers');
    await countInput.fill('2');
    await countInput.press('Enter');
    assert.equal(await page.getByLabel('Tester 3 name').count(), 0);
    await countInput.fill('3');
    await countInput.press('Enter');
    assert.equal(await page.getByLabel('Tester 3 name').inputValue(), 'Quinn');
    // Remove Quinn and click Undo.
    await page.getByRole('button', { name: 'Remove Quinn' }).click();
    assert.equal(await page.getByLabel('Tester 3 name').count(), 0);
    await page.getByRole('button', { name: 'Undo' }).click();
    assert.equal(await page.getByLabel('Tester 3 name').inputValue(), 'Quinn');
    // Launch and verify Tester details bar shows role and task in Live view.
    await page.getByRole('button', { name: /Launch 3 testers/ }).click();
    await page.getByRole('tab', { name: /Aria/ }).waitFor();
    await page.getByText('Tester details').click();
    await page.getByText('Task: Test auth boundaries.').waitFor();
  },
  async 'a task that is missing is pointed at on its own card, also in a small window'() {
    const page = await open('&late');
    await page.setViewportSize({ width: 820, height: 560 });
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'Customize testers' }).click();
    await page.getByLabel('Testing instructions').fill('');
    await page.getByLabel('Number of testers').fill('12');
    await page.getByLabel('Number of testers').press('Enter');
    await page.getByLabel('Task for Wren').fill('Check the prices.');
    for (let index = 1; index < 12; index++)
      if (index !== 9) await page.locator(`[data-tester-task="${index}"]`).fill('Check the forms.');
    await page.getByRole('button', { name: /Launch 12 testers/ }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'add a task for Cleo' });
    await alert.waitFor();
    assert.equal(await page.getByRole('alert').count(), 1);
    assert.ok(await page.getByLabel('Task for Cleo').evaluate((task) => task === document.activeElement));
    const box = (await alert.boundingBox())!;
    assert.ok(box.y >= 0 && box.y + box.height <= 560, 'the message is on screen');
  },
  async 'testers of an Electron app can be customized, without viewports and users'() {
    const page = await open('&late');
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'Electron app' }).click();
    await page.getByLabel('Project folder or packaged app').fill('/Users/me/notes');
    await page.getByRole('button', { name: 'Customize testers' }).click();
    assert.equal(await page.getByLabel('Tester 1 viewport').count(), 0);
    assert.equal(await page.getByLabel('Tester 1 user').count(), 0);
    await page.getByLabel('Tester 1 name').fill('Aria');
    for (const index of [0, 1, 2]) await page.locator(`[data-tester-task="${index}"]`).fill('Check the notes.');
    assert.equal(await page.locator('.plan').getByText('1280 × 800').count(), 3);
    await page.getByRole('button', { name: /Launch 3 testers/ }).click();
    await page.getByRole('tab', { name: /Aria/ }).waitFor();
  },
  async 'timeline follows, but not once scrolled up'() {
    const p = await open('&late');
    const box = p.locator('aside .vl'),
      gap = () => box.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight);
    await mock(p, 'advance(60)');
    await p.waitForTimeout(150);
    assert.ok((await gap()) < 3);
    await box.evaluate((e) => {
      e.scrollTop = 0;
    });
    await p.waitForTimeout(80);
    await mock(p, 'advance(30)');
    await p.waitForTimeout(150);
    assert.equal(await box.evaluate((e) => e.scrollTop), 0);
  },
  async 'a session with 3,000 steps stays smooth'() {
    const p = await open('&passes=140');
    await p.waitForTimeout(400);
    const rows = await p.locator('aside [data-vi]').count();
    assert.ok(rows > 10 && rows < 120, rows + ' rows in the document');
    const r = await p.evaluate(async () => {
      const box = document.querySelector('aside .vl')!,
        long: number[] = [];
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) long.push(e.duration);
      }).observe({ entryTypes: ['longtask'] });
      const frame = () => new Promise((f) => requestAnimationFrame(f));
      let worst = 0;
      for (let i = 0; i < 120; i++) {
        const t = performance.now();
        box.scrollTop = (i * 7919) % box.scrollHeight;
        if (i % 10 === 0) (window as unknown as { probeMock: { advance(n: number): void } }).probeMock.advance(1);
        await frame();
        worst = Math.max(worst, performance.now() - t);
      }
      return { height: box.scrollHeight, worst, long };
    });
    console.log(
      `  ${rows} rows of ${Math.round(r.height / 32)} rendered, worst frame ${r.worst.toFixed(0)} ms, ${r.long.length} tasks over 50 ms`,
    );
    assert.ok(r.height > 50_000);
    assert.ok(r.worst < 120);
    await p.keyboard.press('2');
    await p.getByRole('button', { name: 'Next bug' }).click();
    await p.keyboard.press('Space').catch(() => {});
    const t0 = await p.locator('[data-playhead]').evaluate((e) => (e as HTMLElement).style.left);
    await p.getByRole('button', { name: 'Play', exact: true }).click();
    await p.waitForTimeout(600);
    assert.notEqual(await p.locator('[data-playhead]').evaluate((e) => (e as HTMLElement).style.left), t0);
  },
  async 'a downloaded update is offered, and restarting asks first while testers are active'() {
    const p = await open();
    await p.addInitScript(() => {
      const listeners: Record<string, (value?: unknown) => void> = {};
      const update = { version: '0.1.0', newVersion: null, percent: 0, hasChecked: true, problem: '' };
      const calls: string[] = [];
      Object.assign(window, {
        shell: { listeners, update, calls },
        probe: {
          platform: 'darwin',
          onOpenFinding() {},
          onOpenSession() {},
          onDeepLink() {},
          onShowUpdates: (listener: () => void) => (listeners.show = listener),
          onUpdate: (listener: () => void) => (listeners.update = listener),
          update: () => Promise.resolve({ ...update, status: 'idle' }),
          checkForUpdate: () => calls.push('check'),
          restartToUpdate: () => calls.push('restart'),
        },
      });
    });
    await p.reload();
    const calls = () => p.evaluate('window.shell.calls.join()');
    const push = (changes: object) =>
      p.evaluate(`window.shell.listeners.update({ ...window.shell.update, ...${JSON.stringify(changes)} })`);
    await p.locator('main [role=tabpanel]').first().waitFor();
    const offer = p.getByRole('navigation').getByRole('button', { name: 'Restart to update' });
    assert.equal(await offer.count(), 0);

    await p.evaluate('window.shell.listeners.show()');
    await p.getByText('You have the latest version.').waitFor();
    await p.getByRole('button', { name: 'Check for updates' }).click();
    assert.equal(await calls(), 'check');
    await push({ status: 'failed', problem: 'No connection.' });
    await p.getByText('No connection.').waitFor();
    await push({ status: 'downloading', newVersion: '0.2.0', percent: 40 });
    await p.getByText('Downloading version 0.2.0, 40%').waitFor();
    assert.equal(await offer.count(), 0);

    await push({ status: 'ready', newVersion: '0.2.0' });
    await p.screenshot({ path: fileURLToPath(new URL('out/update-ready.png', import.meta.url)) });
    await offer.click();
    await p.getByRole('dialog', { name: 'Restart to update' }).waitFor();
    await p.screenshot({ path: fileURLToPath(new URL('out/update-dialog.png', import.meta.url)) });
    await p.getByRole('button', { name: 'Later' }).click();
    assert.equal(await calls(), 'check');
    await offer.click();
    await p.getByRole('button', { name: 'Stop and restart' }).click();
    assert.equal(await calls(), 'check,restart');

    await push({ status: 'idle' });
    await p.getByRole('button', { name: 'Hide sidebar' }).click();
    await push({ status: 'ready', newVersion: '0.2.0' });
    await p.getByText('Probe 0.2.0 is ready to install.').waitFor();
    await p.locator('.pb > [role=status]').getByRole('button', { name: 'Restart to update' }).click();
    await p.getByRole('dialog', { name: 'Restart to update' }).waitFor();
  },
};
const failed: string[] = [];
await Promise.all(
  Object.entries(checks).map(async ([name, run]) => {
    try {
      await run();
      console.log('✔ ' + name);
    } catch (e) {
      failed.push(name);
      console.log('✖ ' + name + '\n  ' + (e instanceof Error ? e.message.split('\n').slice(0, 6).join('\n  ') : e));
    }
  }),
);
await browser.close();
await server.close();
process.exit(failed.length ? 1 : 0);
