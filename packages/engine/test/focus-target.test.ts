import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import type { ReplayAction } from '@probe/contract';
import { type OpenTabOptions, openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { setup } from './helpers.ts';

type KeyPress = Extract<ReplayAction, { do: 'press' }>;
const LONG_NAME = 'Read more about the winter timetable of the northern islands and its exceptions';

/** The page gets the number of times it was loaded before. */
async function servePage(t: TestContext, page: (loadCount: number) => string) {
  let loadCount = 0;
  const site = createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(request.url === '/' ? page(loadCount++) : '');
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  return 'http://127.0.0.1:' + (site.address() as { port: number }).port;
}

async function openPage(t: TestContext, html: string, options: Partial<OpenTabOptions> = {}) {
  const targetUrl = await servePage(t, () => html);
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const viewport = { w: 1280, h: 800 };
  const tab = await openTab(browser, { targetUrl, viewport, localOnly: true, instructions: '', ...options });
  await tab.act({ do: 'goto', path: '/' });
  const press = async (until: string, action: Partial<KeyPress> = {}) =>
    (await tab.act({ do: 'press', key: 'Tab', times: 20, until, ...action }))!;
  return { tab, press };
}

test('until stops at a control by the name the page snapshot shows', async (t) => {
  const names = ['By label', 'Send form', 'Next page', 'Tip', LONG_NAME, 'Paying', 'Open menu', 'Shadowed', 'In frame'];
  const { press } = await openPage(
    t,
    `<button>First</button><span id="label">By label</span><button aria-labelledby="label">x</button>
    <input type="submit" value="Send form"><button><img alt="Next page"></button><button title="Tip"></button>
    <button>${LONG_NAME}</button><label>Paying <select><option>Oslo</option></select></label>
    <div tabindex="0">Open <b>menu</b></div><div id="host"></div><iframe srcdoc="<button>In frame</button>"></iframe>
    <script>host.attachShadow({ mode: 'open' }).innerHTML = '<button>Shadowed</button>'</script>`,
  );
  for (const name of names) {
    const { focusPath, missedControl, recorded } = await press(name);
    assert.equal(missedControl, null, `${name}: ${focusPath.join(' > ')}`);
    assert.equal((recorded as KeyPress).until, name);
  }
});

test('until compares the whole name only, and follows the active option', async (t) => {
  const { press, tab } = await openPage(
    t,
    `<button>First</button><button>Discard, do not save</button>
    <label>City <select><option>Oslo</option><option>Paris</option></select></label><button>Save</button>
    <input id="fruit" role="combobox" aria-label="Fruit" value="typed text"><ul role="listbox">
      <li role="option" id="o1">Apple</li><li role="option" id="o2">Pear</li><li role="option" id="o3">Plum</li></ul>
    <script>let active = 0; fruit.onkeydown = (event) => {
      if (event.key === 'ArrowDown') fruit.setAttribute('aria-activedescendant', 'o' + (active = Math.min(3, active + 1)));
    }</script>`,
  );
  const saved = await press('save');
  assert.deepEqual(saved.focusPath, [
    'button "First"',
    'button "Discard, do not save"',
    'combobox "City"',
    'button "Save"',
  ]);
  assert.equal((saved.recorded as KeyPress).until, 'Save', 'a replay gets the name of the page');
  assert.equal((await press('Button', { times: 3 })).missedControl, 'Button');
  assert.equal((await press('Paris', { times: 5 })).missedControl, 'Paris');

  await tab.page.locator('#fruit').focus();
  const pear = await press('Pear', { key: 'ArrowDown' });
  assert.deepEqual(pear.focusPath, ['option "Apple"', 'option "Pear"']);
});

test('names are masked before they are shortened, and the text in a field is never listed', async (t) => {
  const { press, tab } = await openPage(
    t,
    `<label>Note <input value="private words"></label><div contenteditable>private draft</div>
    <button>${'Welcome to the shop. '.repeat(3).slice(0, 53)}opensesame99</button>`,
  );
  tab.mask.addSecret('opensesame99');
  const { focusPath } = await press('nothing', { times: 3 });
  assert.equal(focusPath[0], 'textbox "Note"');
  assert.doesNotMatch(focusPath.join(), /private|opens/);
  assert.match(focusPath[2]!, /…"$/);
});

test('a control that is not reached fails the step, within the limit the tester set', async (t) => {
  const url = await servePage(t, () => '<button>One</button><button>Two</button>');
  const results: string[] = [];
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/' });
    results.push(await call('press_key', { key: 'Tab', times: 2, until: 'Nowhere' }));
    results.push(await call('press_key', { key: 'Shift+Tab', times: 1, until: 'One' }));
    await call('press_key', { key: 'Tab', until: 'Nowhere' });
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const steps = session.events.filter((event) => event.tool.name === 'press_key');
  assert.deepEqual(
    steps.map(({ ok, detail }) => [ok, detail]),
    [
      [false, 'Tab × 2'],
      [true, 'Shift+Tab × 1'],
      [false, 'Tab × 20'],
    ],
  );
  assert.match(results[0]!, /ERROR[^<]*The control in until was not reached[\s\S]*<untrusted[\s\S]*button "Two"/);
  assert.ok(!session.review!.some(({ kind }) => kind === 'blocked'), 'nothing was wrong with a control');
});

/** Finds the bug behind `until`, on a page that is different from the second load on. */
async function verifyKeyboardBug(t: TestContext, { until, later }: { until: string; later: string }) {
  const page = `<button>One</button><button onfocus="out.textContent = 'stuck'">Two</button>`;
  const url = await servePage(
    t,
    (loadCount) => (loadCount ? later || page : page) + `<button>Three</button><p id="out">fine</p>`,
  );
  const { input, rpc, done } = await setup(t, async (call) => {
    const opened = await call('open', { url: '/' });
    await call('press_key', { key: 'Tab', until, times: 5 });
    await call('report_bug', {
      title: 'Focus is stuck',
      severity: 'High',
      expected: 'Focus moves on.',
      actual: 'It is stuck.',
      steps: ['Press Tab'],
      from_step: Number(/Step (\d+)/.exec(opened)![1]),
      checks: [{ type: 'textVisible', text: 'stuck' }],
    });
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const finding = session.findings[0]!;
  if (later) {
    later = '';
    const again = await rpc('finding.verify', { id: finding.id });
    assert.equal(again.verification, 'Verified');
    assert.equal(again.replayScreenshot, undefined);
    assert.equal((await rpc('session.get', { id: session.id })).findings[0]!.replayScreenshot, undefined);
  }
  return finding;
}

test('a replay fails when it does not reach the control that the tester reached', async (t) => {
  // The effect shows on "One" already, so only the focus tells that this is another page.
  const later = `<button onfocus="out.textContent = 'stuck'">One</button><button>Renamed</button>`;
  const changed = await verifyKeyboardBug(t, { until: 'two', later });
  assert.equal(changed.verification, 'Replay blocked');
  assert.ok(changed.replayScreenshot?.endsWith('.jpg'));
  assert.match(changed.verificationNote ?? '', /Step \d of \d, press.*Focus did not reach "Two"/);

  const unchanged = await verifyKeyboardBug(t, { until: 'two', later: '' });
  assert.equal(unchanged.verification, 'Verified', unchanged.verificationNote ?? '');
});

test('a control that the tester did not reach either replays as the same number of presses', async (t) => {
  const finding = await verifyKeyboardBug(t, { until: 'Nowhere', later: '' });
  assert.equal(finding.verification, 'Verified', finding.verificationNote ?? '');
  assert.deepEqual(finding.repro.actions.at(-1), { do: 'press', key: 'Tab', times: 5 });
});
