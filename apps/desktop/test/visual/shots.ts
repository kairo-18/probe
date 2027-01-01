/**
 * Drives the mock through every screen and saves screenshots in the sizes and states of docs/design-reference,
 * plus the states the design lacks. Run: node test/visual/shots.ts [name-filter]
 * Output: test/visual/out/<name>.png, and out/compare/<name>.png with the reference on the left.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Page, chromium } from 'playwright-core';
import { build, preview } from 'vite';

const here = fileURLToPath(new URL('.', import.meta.url)),
  root = fileURLToPath(new URL('../..', import.meta.url)),
  refs = fileURLToPath(new URL('../../../../docs/design-reference/', import.meta.url));
const out = here + 'out/';
interface Shot {
  name: string;
  q?: string;
  w?: number;
  go?: (p: Page) => Promise<unknown>;
}

const tab = (p: Page, n: string) => p.getByRole('tab', { name: n }).click();
const btn = (p: Page, n: string | RegExp) =>
  p
    .getByRole('button', { name: n, exact: typeof n === 'string' })
    .first()
    .click();
const mock = (p: Page, fn: string) => p.evaluate(`window.probeMock.${fn}`);
const replayAt = (p: Page, t: number) => mock(p, `open('probe://s1?t=${t}')`);
const L = '&late',
  light = '&late&theme=light';

const shots: Shot[] = [
  { name: '01-live-dark' },
  {
    name: '02-live-network-dark',
    go: async (p) => {
      await btn(p, 'Toggle console and network panel');
      await tab(p, 'Network');
    },
  },
  { name: '03-live-all-testers-dark', go: (p) => p.keyboard.press('g') },
  {
    name: '04-live-pinned-step-dark',
    go: async (p) => {
      await mock(p, 'advance(1)');
      await btn(p, /0:36/);
    },
  },
  {
    name: '05-live-steer-note-dark',
    go: async (p) => {
      await mock(p, 'advance(1)');
      await p.getByLabel('Message Wren').fill('Try paying with an expired card');
      await btn(p, 'Send');
    },
  },
  {
    name: '06-live-bug-toast-dark',
    go: async (p) => {
      await mock(p, 'advance(11)');
    },
  },
  {
    name: '07-command-palette-dark',
    go: async (p) => {
      await p.keyboard.press('Meta+k');
    },
  },
  {
    name: '08-live-finished-session-dark',
    go: async (p) => {
      await btn(p, /Phone checkout/);
      await tab(p, 'Live');
    },
  },
  { name: '09-new-session-dark', q: L, go: (p) => p.keyboard.press('n') },
  {
    name: '09b-new-session-sign-in-open-dark',
    q: L,
    go: async (p) => {
      await p.keyboard.press('n');
      await btn(p, 'Sign in…');
      await p.getByText('Use the browser window').waitFor();
    },
  },
  {
    name: '09c-new-session-signed-in-light',
    q: light,
    go: async (p) => {
      await p.keyboard.press('n');
      await btn(p, 'Sign in…');
      await btn(p, 'Save sign-in');
      await p.getByText('Saved just now').waitFor();
    },
  },
  {
    name: '09d-new-session-two-users-dark',
    q: L,
    go: async (p) => {
      await p.keyboard.press('n');
      for (const name of ['Admin', 'Member']) {
        await p.getByLabel('Name of the user').fill(name);
        await p.keyboard.press('Enter');
        await btn(p, 'Save sign-in');
        await p.getByRole('switch', { name: `Test as ${name}` }).waitFor();
      }
    },
  },
  {
    name: '09e-live-long-user-name-800-dark',
    q: L,
    w: 800,
    go: async (p) => {
      await p.keyboard.press('n');
      for (const name of ['Regional Customer Support Team Admins 26', 'Member']) {
        await p.getByLabel('Name of the user').fill(name);
        await p.keyboard.press('Enter');
        await btn(p, 'Save sign-in');
        await p.getByRole('switch', { name: `Test as ${name}` }).waitFor();
      }
      await btn(p, /^Launch/);
      // The name is cut off, not the strategy.
      const strategy = p
        .getByRole('tab', { name: /Regional/ })
        .first()
        .getByText('· First-time visitor');
      assert.ok(await strategy.evaluate((element) => element.scrollWidth <= element.clientWidth));
    },
  },
  {
    name: '10-new-session-error-dark',
    q: L,
    go: async (p) => {
      await p.keyboard.press('n');
      await p.getByText('Advanced settings').click();
      for (const n of [/^Exploratory/, /^Edge cases/, /^Responsive/])
        await p.getByRole('checkbox', { name: n }).click();
      await btn(p, /^Launch/);
    },
  },
  {
    name: '11-new-project-form-dark',
    q: L,
    go: async (p) => {
      await p.keyboard.press('n');
      await btn(p, 'New project');
    },
  },
  {
    name: '12-findings-empty-dark',
    q: L,
    go: async (p) => {
      await p.keyboard.press('n');
      await btn(p, 'New project');
      await p.getByLabel('Project name').fill('skerry-kiosk');
      await p.getByLabel('Folder').fill('~/code/skerry-kiosk');
      await p.getByLabel('App URL').fill('http://localhost:4000');
      await p.getByLabel('Testing instructions').fill('Check the kiosk. Everything.');
      await p.getByText('Advanced settings').click();
      await p.getByRole('slider', { name: 'Testers' }).fill('6');
      await p.getByLabel('Budget').fill('25');
      await btn(p, /^Launch/);
      await p.getByText('launched against').waitFor();
      await mock(p, 'pause()');
      await tab(p, 'Findings');
    },
  },
  {
    name: 'x19-compare',
    q: L,
    go: async (page) => {
      await replayAt(page, 91);
      await btn(page, 'Compare before / after');
    },
  },
  { name: '13-replay-dark', q: L, go: (p) => replayAt(p, 91) },
  {
    name: '14-replay-inspector-tool-call-dark',
    q: L,
    go: async (p) => {
      await replayAt(p, 91);
      await tab(p, 'Tool call');
      await p.keyboard.press('ArrowLeft');
    },
  },
  {
    name: 'regression-checks-dark',
    q: L,
    go: async (page) => {
      await tab(page, 'Findings');
      await btn(page, /^Critical/);
      await btn(page, 'More');
      await btn(page, 'Save regression check');
      await page.getByPlaceholder('Total $60').fill('Booking confirmed');
      await page.evaluate(`{
        const rpc=window.probeMock.rpc;
        const save=rpc['regression.save'];
        rpc['regression.save']=params=>new Promise(resolve=>{
          rpc['regression.save']=save;
          window.probeMock.finishSave=()=>resolve(save(params));
        });
      }`);
      await page.getByPlaceholder('Total $60').press('Enter');
      await page.getByText('Saving…', { exact: true }).waitFor();
      assert.ok(await page.getByRole('button', { name: 'Cancel' }).isDisabled());
      await page.keyboard.press('Escape');
      await page.mouse.click(5, 5);
      assert.ok(await page.getByRole('dialog').isVisible());
      await page.waitForFunction((name) => Object.hasOwn(Reflect.get(window, 'probeMock'), name), 'finishSave');
      await mock(page, 'finishSave()');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await btn(page, /^Regression checks/);
      await page.getByText('Not run yet').waitFor();
      await page.evaluate(`{
        const rpc=window.probeMock.rpc;
        const run=rpc['regression.run'];
        rpc['regression.run']=()=>new Promise((resolve,reject)=>{
          rpc['regression.run']=run;
          window.probeMock.failReplay=()=>reject(new Error('Replay interrupted'));
        });
      }`);
      await btn(page, 'Run all');
      await page.getByText('Running 1 of 1').waitFor();
      await page.keyboard.press('3');
      await btn(page, /^Regression checks/);
      await page.getByText('Running 1 of 1').waitFor();
      await btn(page, 'Stop after this check');
      await page.getByText('Finishing current check…').waitFor();
      await mock(page, 'failReplay()');
      await page.getByRole('alert').filter({ hasText: 'Replay interrupted' }).waitFor();
      await btn(page, /^Run Double-clicking/);
      await page.getByText('Bug present', { exact: true }).waitFor();
      await page.getByText('1 failing').waitFor();
      await btn(page, /^Edit Double-clicking/);
      assert.ok(await page.getByPlaceholder('Total $60').evaluate((input) => input === document.activeElement));
      await page.evaluate(`{
        const rpc=window.probeMock.rpc;
        rpc['regression.save']=()=>new Promise((resolve,reject)=>{
          window.probeMock.rejectRemoval=()=>reject(new Error('Check in use'));
        });
      }`);
      await btn(page, 'Remove check');
      await page.getByText('Removing…', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      assert.ok(await page.getByRole('button', { name: 'Cancel' }).isDisabled());
      await page.waitForFunction((name) => Object.hasOwn(Reflect.get(window, 'probeMock'), name), 'rejectRemoval');
      await mock(page, 'rejectRemoval()');
      await page.getByRole('alert').filter({ hasText: 'Check in use' }).waitFor();
      await btn(page, 'Cancel');
      await page.getByText('Bug present', { exact: true }).waitFor();
    },
  },
  {
    name: 'regression-stopped-narrow',
    q: L,
    go: async (page) => {
      await tab(page, 'Findings');
      await btn(page, /^Critical/);
      await btn(page, 'More');
      await btn(page, 'Save regression check');
      await page.getByPlaceholder('Total $60').fill('Booking confirmed');
      await btn(page, 'Save check');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.evaluate(`{
        const rpc=window.probeMock.rpc;
        const list=rpc['regression.list'];
        rpc['regression.list']=params=>{
          const [first]=list(params);
          return first?[first,...Array.from({length:8},(_,index)=>({
            ...first,id:'previous'+index,title:'Checkout flow '+(index+2),
            regression:{...first.regression,lastRun:{status:'Passed',at:Date.UTC(2026,11,26),note:''}}
          }))]:[];
        };
        const run=rpc['regression.run'];
        rpc['regression.run']=params=>new Promise(resolve=>{
          window.probeMock.finishReplay=()=>{
            const result=run(params);
            result.regression.lastRun.status='Passed';
            resolve(result);
          };
        });
      }`);
      await btn(page, /^Regression checks/);
      await page.getByRole('button', { name: 'Edit Checkout flow 9' }).waitFor();
      await btn(page, 'Run all');
      await btn(page, 'Stop after this check');
      await page.waitForFunction((name) => Object.hasOwn(Reflect.get(window, 'probeMock'), name), 'finishReplay');
      await mock(page, 'finishReplay()');
      await page.setViewportSize({ width: 820, height: 560 });
      await page.getByText('Stopped after 1 of 9').waitFor();
      assert.equal(await page.getByText(/Earlier result/).count(), 8);
    },
  },
  { name: '15-findings-dark', q: L, go: (p) => tab(p, 'Findings') },
  {
    name: '16-dialog-send-to-agent-dark',
    q: L,
    go: async (p) => {
      await tab(p, 'Findings');
      await btn(p, /Return date can be/);
      await p.keyboard.press('a');
      await btn(p, /^Critical/);
      await p.keyboard.press('s');
      await p.getByText('regression test').waitFor({ state: 'attached' });
    },
  },
  {
    name: '17-dialog-export-dark',
    q: L,
    go: async (p) => {
      await tab(p, 'Findings');
      await btn(p, 'Export all');
      await p.getByRole('button', { name: 'Playwright stub' }).waitFor();
    },
  },
  {
    name: '18-map-dark',
    q: L,
    go: async (p) => {
      await p.keyboard.press('4');
      await btn(p, /^Passengers/);
    },
  },
  {
    name: '19-map-journey-failed-node-dark',
    q: L,
    go: async (p) => {
      await p.keyboard.press('4');
      await btn(p, 'Pay twice');
      await btn(p, /^Booked twice/);
    },
  },
  { name: '20-settings-ai-providers-dark', q: L, go: (p) => p.keyboard.press(',') },
  { name: '21-live-light', q: '&theme=light' },
  { name: '22-new-session-light', q: light, go: (p) => p.keyboard.press('n') },
  { name: '23-replay-light', q: light, go: (p) => replayAt(p, 91) },
  { name: '24-findings-light', q: light, go: (p) => p.keyboard.press('3') },
  {
    name: '25-map-light',
    q: light,
    go: async (p) => {
      await p.keyboard.press('4');
      await btn(p, /^Passengers/);
    },
  },
  {
    name: '26-settings-appearance-light',
    q: light,
    go: async (p) => {
      await p.keyboard.press(',');
      await tab(p, 'Appearance');
    },
  },
  { name: '27-live-narrow-820-dark', w: 820 },
  { name: '28-findings-narrow-820-dark', w: 820, q: L, go: (p) => p.keyboard.press('3') },
  { name: '29-live-narrow-480-dark', w: 480 },
  // Beyond the design.
  { name: 'x01-first-run', q: '&state=empty' },
  { name: 'x02-signed-out', q: '&state=signedout', go: (p) => p.keyboard.press('n') },
  { name: 'x03-subscription', q: '&state=subscription', go: (p) => p.keyboard.press('n') },
  { name: 'x04-no-default-model', q: '&nodefault', go: (p) => p.keyboard.press('n') },
  { name: 'x05-tester-failed', q: '&state=failed' },
  { name: 'x06-failed-before-first-step', q: '&state=failed', go: (p) => p.getByRole('tab', { name: /Pike/ }).click() },
  { name: 'x07-engine-starting', q: '&state=starting' },
  { name: 'x08-engine-lost', q: '&state=lost', go: (p) => p.getByText('Reconnecting').waitFor() },
  { name: 'x09-zero-bugs', q: '&state=zero', go: (p) => p.getByText('What limited this run').waitFor() },
  { name: 'x10-unverified', q: L + '&state=unverified', go: (p) => p.keyboard.press('3') },
  {
    name: 'x11-settings-clis',
    go: async (p) => {
      await p.keyboard.press(',');
      await tab(p, 'Agent CLIs');
    },
  },
  {
    name: 'x12-settings-testing',
    go: async (p) => {
      await p.keyboard.press(',');
      await tab(p, 'Testing defaults');
    },
  },
  {
    name: 'x13-settings-storage',
    go: async (p) => {
      await p.keyboard.press(',');
      await tab(p, 'Storage and recording');
    },
  },
  {
    name: 'x14-settings-keys',
    go: async (p) => {
      await p.keyboard.press(',');
      await tab(p, 'Keyboard shortcuts');
    },
  },
  {
    name: 'x15-replay-480',
    w: 480,
    q: L,
    go: async (p) => {
      await replayAt(p, 91);
      await p.keyboard.press('\\');
    },
  },
  { name: 'x16-map-480', w: 480, q: L, go: (p) => p.keyboard.press('4') },
  {
    name: 'x17-settings-clis-missing',
    q: '&state=noharness',
    go: async (p) => {
      await p.keyboard.press(',');
      await tab(p, 'Agent CLIs');
    },
  },
  {
    name: 'x20-run-ended',
    q: '&passes=1',
    go: async (page) => {
      await mock(page, 'advance(400)');
      await page.getByRole('region', { name: 'Run result' }).getByText('known pages reached').waitFor();
    },
  },
  {
    name: 'x21-six-testers',
    q: L,
    go: async (page) => {
      await page.keyboard.press('n');
      await page.getByText('Advanced settings').click();
      await page.getByRole('slider', { name: 'Testers' }).fill('6');
      await btn(page, /^Launch/);
      await page.getByText('launched against').waitFor();
      await mock(page, 'pause()');
      await mock(page, 'advance(40)');
      await page.keyboard.press('g');
      await page.keyboard.press('t');
      await page.locator('.stage-tile').nth(5).waitFor();
      const widths = await page
        .locator('.stage-tile')
        .evaluateAll((tiles) => tiles.map((tile) => tile.getBoundingClientRect().width));
      assert.equal(widths.length, 6);
      assert.ok(Math.min(...widths) > 140, 'phones stay readable: ' + widths.join(' '));
    },
  },
  {
    name: 'x22-check-fix',
    q: L,
    go: async (page) => {
      await tab(page, 'Findings');
      await btn(page, /^Critical/);
      await btn(page, 'Send to agent');
      await page.getByRole('dialog').getByRole('button', { name: 'Send to agent' }).click();
      await btn(page, 'Check fix');
      await page.getByText('Every replay ran the original steps').waitFor();
    },
  },
  {
    name: 'x23-project-bugs',
    q: L,
    go: async (page) => {
      await btn(page, /^All bugs/);
      await page.getByText('Still there').first().waitFor();
    },
  },
  { name: 'x24-stop-confirmation', go: (page) => btn(page, 'Stop all') },
  {
    name: 'x25-session-menu',
    go: async (page) => {
      await page.getByRole('button', { name: /^Phone checkout/ }).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename…' }).waitFor();
    },
  },
  {
    name: 'x26-screenshot',
    q: L,
    go: async (page) => {
      await tab(page, 'Findings');
      await btn(page, 'Enlarge screenshot');
      await page.getByRole('dialog').waitFor();
    },
  },
  {
    name: 'x27-new-session-starters',
    q: L,
    go: async (page) => {
      await page.keyboard.press('n');
      await page.getByLabel('Testing instructions').fill('');
      await page.getByRole('button', { name: 'Break the forms' }).waitFor();
    },
  },
  {
    name: 'x18-edit-project',
    go: async (p) => {
      await p.keyboard.press('Control+k');
      await p.keyboard.type('edit');
      await p.keyboard.press('Enter');
      await p.getByText('Remove project').waitFor();
    },
  },
];

const only = process.argv[2];
const list = shots.filter((s) => !only || s.name.includes(only));
if (!only) rmSync(out, { recursive: true, force: true });
mkdirSync(out + 'compare', { recursive: true });
await build({ root, logLevel: 'warn' });
const server = await preview({ root, logLevel: 'warn', preview: { port: 0, host: '127.0.0.1' } });
const base = server.resolvedUrls!.local[0]!;
const exe = process.env.CHROMIUM ?? chromium.executablePath();
const browser = await chromium.launch(existsSync(exe) ? { executablePath: exe } : { channel: 'chrome' });
const problems: string[] = [],
  scores: string[] = [];

async function take(s: Shot): Promise<void> {
  const page = await browser.newPage({ viewport: { width: s.w ?? 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => problems.push(s.name + ': ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(s.name + ': ' + m.text());
  });
  try {
    await page.goto(base + '?mock&chrome=mock&platform=mac&paused&fresh' + (s.q ?? ''));
    await page
      .getByText(s.q?.includes('starting') ? 'Starting Probe’s engine' : 'Settings', { exact: true })
      .first()
      .waitFor({ state: s.w ? 'attached' : 'visible' })
      .catch((e: unknown) => {
        if (!s.w) throw e;
      });
    await page.locator('main h1').waitFor({ state: 'attached' });
    await page.waitForTimeout(150);
    await s.go?.(page);
    await page.mouse.move(700, 895);
    await page.waitForTimeout(350);
    await page.screenshot({ path: out + s.name + '.png' });
    const ref = refs + s.name + '.png';
    if (existsSync(ref)) await compare(s.name, ref);
  } catch (e) {
    problems.push(s.name + ': ' + (e instanceof Error ? e.message.split('\n')[0] : e));
    await page.screenshot({ path: out + s.name + '-problem.png' }).catch(() => {});
  }
  await page.close();
}
/** Reference and ours next to each other, and the share of pixels that differ clearly. */
async function compare(name: string, ref: string): Promise<void> {
  const page = await browser.newPage(),
    uri = (f: string) => 'data:image/png;base64,' + readFileSync(f).toString('base64');
  const r = await page.evaluate(
    async ([a, b]) => {
      const load = async (src: string) => {
        const i = new Image();
        i.src = src;
        await i.decode();
        return i;
      };
      const [x, y] = [await load(a!), await load(b!)],
        w = x.width,
        h = x.height,
        c = document.createElement('canvas'),
        g = c.getContext('2d', { willReadFrequently: true })!;
      c.width = w * 2 + 10;
      c.height = h;
      g.fillStyle = '#f0f';
      g.fillRect(0, 0, c.width, h);
      g.drawImage(x, 0, 0);
      g.drawImage(y, w + 10, 0);
      const p = g.getImageData(0, 0, w, h).data,
        q = g.getImageData(w + 10, 0, w, h).data;
      let n = 0;
      for (let i = 0; i < p.length; i += 4)
        if (Math.abs(p[i]! - q[i]!) + Math.abs(p[i + 1]! - q[i + 1]!) + Math.abs(p[i + 2]! - q[i + 2]!) > 60) n++;
      return { png: c.toDataURL('image/png').split(',')[1]!, share: n / (w * h) };
    },
    [uri(ref), uri(out + name + '.png')],
  );
  writeFileSync(out + 'compare/' + name + '.png', Buffer.from(r.png, 'base64'));
  scores.push(name + '  ' + (r.share * 100).toFixed(2) + '%');
  await page.close();
}

const started = Date.now(),
  queue = [...list];
await Promise.all(
  Array.from({ length: 10 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) await take(s);
  }),
);
await browser.close();
await server.close();
console.log(scores.sort().join('\n'));
console.log(`${list.length} screenshots in ${((Date.now() - started) / 1000).toFixed(1)} s, ${out}`);
assert.deepEqual(problems, [], 'every screen renders without errors');
