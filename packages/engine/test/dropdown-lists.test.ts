import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import type { ReplayAction } from '@probe/contract';
import { type OpenTabOptions, openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { setup } from './helpers.ts';

/** Fills in `makeDropdown(control, list, delayMs)`: a click adds or removes the list, which reports what was chosen. */
const SCRIPT = `<p id="out">nothing chosen</p><script>
  function choose(name) { out.textContent = 'Chose ' + name; }
  function makeDropdown(control, list, delayMs = 0, onOpen = () => {}) {
    const holder = document.createElement('div');
    holder.innerHTML = list;
    const element = holder.firstElementChild;
    for (const option of element.children) option.addEventListener('click', () => choose('own ' + option.textContent));
    control.onclick = () => {
      const isOpen = element.isConnected;
      if (control.hasAttribute('aria-expanded')) control.setAttribute('aria-expanded', String(!isOpen));
      if (isOpen) return element.remove();
      const open = () => { document.body.append(element); onOpen(); };
      if (delayMs) setTimeout(open, delayMs); else open();
    };
  }
</script>`;
const OWN_LIST = '<div role="listbox" id="own"><div role="option">Alpha</div><div role="option">Beta</div></div>';
/** Belongs to something else on the page, and has an option of the same name. */
const OTHER_LIST = `<div role="listbox" aria-label="Other"><div role="option" onclick="choose('other Alpha')">Alpha</div></div>`;

async function servePages(t: TestContext, pages: Record<string, string>) {
  const requests: string[] = [];
  const site = createServer((request, response) => {
    requests.push(request.url!);
    response.setHeader('content-type', 'text/html');
    response.end(pages[request.url!] ?? '<h1>Elsewhere</h1>');
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  return { url: 'http://127.0.0.1:' + (site.address() as { port: number }).port, requests };
}

async function openPage(t: TestContext, html: string, options: Partial<OpenTabOptions> = {}) {
  const { url, requests } = await servePages(t, { '/': SCRIPT + html });
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const viewport = { w: 1280, h: 800 };
  const tab = await openTab(browser, { targetUrl: url, viewport, localOnly: true, instructions: '', ...options });
  await tab.act({ do: 'goto', path: '/' });
  const select = (css: string, value: string) => tab.act({ do: 'select', target: { css }, value });
  const readChoice = () => tab.page.locator('#out').textContent();
  return { tab, select, readChoice, requests };
}

test('waits for the list a control names, also when the name comes late, and never uses another', async (t) => {
  const { select, readChoice } = await openPage(
    t,
    `${OTHER_LIST}
    <button id="late" role="combobox" aria-expanded="false" aria-controls="own">Late list</button>
    <button id="named" role="combobox" aria-expanded="false">Named on opening</button>
    <button id="never" role="combobox" aria-expanded="false" aria-controls="gone other-id">Never opens</button>
    <button id="unnamed" role="combobox" aria-expanded="false">Unnamed</button>
    <script>
      const list = ${JSON.stringify(OWN_LIST)};
      makeDropdown(late, list, 150);
      makeDropdown(named, list.replace('own', 'own2'), 0, () => setTimeout(() => named.setAttribute('aria-controls', 'x own2'), 150));
      makeDropdown(unnamed, list.replace('own', 'own3'));
    </script>`,
  );
  await select('#late', 'Alpha');
  assert.equal(await readChoice(), 'Chose own Alpha');
  await select('#late', 'Beta');
  await select('#named', 'Alpha');
  assert.equal(await readChoice(), 'Chose own Alpha');
  await select('#named', 'Beta');
  await assert.rejects(select('#never', 'Alpha'), /No options appeared/);
  await assert.rejects(select('#unnamed', 'Alpha'), /does not say which list/);
  assert.equal(await readChoice(), 'Chose own Beta', 'nothing else was clicked');
});

test('a dropdown inside an iframe chooses from its own frame', async (t) => {
  const frame = `${SCRIPT}<button id="inner" role="combobox" aria-expanded="false" aria-controls="own">Connect</button>
    <script>makeDropdown(inner, ${JSON.stringify(OWN_LIST)})</script>`;
  const { url } = await servePages(t, {
    '/': `${SCRIPT}${OTHER_LIST}<iframe src="/frame" width="600" height="400"></iframe>`,
    '/frame': frame,
  });
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/' });
    const page = await call('read_page');
    await call('select_option', { ref: /combobox.*?ref=(f\d+e\d+)/.exec(page)![1], value: 'Alpha' });
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const step = session.events.find((event) => event.tool.name === 'select_option')!;
  assert.ok(step.ok, step.detail);
  assert.match(String(step.tool.result), /Chose own Alpha/);
  assert.doesNotMatch(String(step.tool.result), /Chose other/);
});

test('a select whose options are replaced never ends on another one', async (t) => {
  const { tab, select } = await openPage(
    t,
    `<select id="city" disabled><option>Paris</option><option>Lyon</option></select>
    <select id="off" disabled><option>Paris</option><option>Lyon</option></select>
    <select id="same"><option value="1">First</option><option value="1">Second</option><option value="">None</option></select>
    <select id="month"><option value="0">1</option><option value="1">2</option><option value="2">3</option></select>
    <script>setTimeout(() => { city.innerHTML = '<option>Berlin</option><option>Hamburg</option>'; city.disabled = false; }, 600)</script>`,
  );
  const readLabel = (css: string) => tab.page.locator(css + ' option:checked').textContent();
  await assert.rejects(select('#city', 'Lyon'), /No option "Lyon"\. Options: Berlin \| Hamburg/);
  assert.equal(await readLabel('#city'), 'Berlin');
  await assert.rejects(select('#off', 'Lyon'), /dropdown is disabled/);
  await select('#same', 'Second');
  assert.equal(await readLabel('#same'), 'Second');
  await select('#same', '');
  assert.equal(await readLabel('#same'), 'None');
  await select('#month', '2');
  assert.equal(await readLabel('#month'), '2', 'the label counts, not a value that looks the same');
});

test('a replay waits longer than a tester for a list that depends on another', async (t) => {
  const page = `<select id="city"><option>Paris</option><option>Lyon</option></select>
    <button id="target" role="combobox" aria-expanded="false" aria-controls="own">Target</button>
    <script>
      setTimeout(() => { city.innerHTML = '<option>Berlin</option><option>Hamburg</option>'; }, 900);
      makeDropdown(target, ${JSON.stringify(OWN_LIST)}, 0, () => setTimeout(() => { own.lastChild.textContent = 'Gamma'; }, 900));
    </script>`;
  const replay = await openPage(t, page, { isReplay: true });
  await replay.select('#city', 'Hamburg');
  assert.equal(await replay.tab.page.locator('#city').inputValue(), 'Hamburg');
  await replay.select('#target', 'Gamma');
  assert.equal(await replay.readChoice(), 'Chose own Gamma');

  const live = await openPage(t, page);
  const startedAt = Date.now();
  await assert.rejects(live.select('#city', 'Hamburg'), /Options: Paris \| Lyon/);
  assert.ok(Date.now() - startedAt < 800, 'a tester hears at once');
});

test('after a refusal the tester can click the option itself, and that replays', async (t) => {
  const twins = OWN_LIST.replace('Beta', 'Alpha');
  const { url } = await servePages(t, {
    '/': `${SCRIPT}<button id="target" role="combobox" aria-label="Connect" aria-expanded="false" aria-controls="own">x</button>
      <script>makeDropdown(target, ${JSON.stringify(twins)})</script>`,
  });
  const { input, rpc, done } = await setup(t, async (call) => {
    const page = await call('open', { url: '/' });
    const refused = await call('select_option', {
      ref: /combobox "Connect".*?ref=(\w+)/.exec(page)![1],
      value: 'Alpha',
    });
    await call('click', { ref: /option "Alpha".*?ref=(\w+)/.exec(refused)![1] });
    await call('report_bug', {
      title: 'Connects to a twin',
      severity: 'High',
      expected: 'It is refused.',
      actual: 'It connects.',
      steps: ['Choose Alpha'],
      from_step: Number(/Step (\d+)/.exec(page)![1]),
      checks: [{ type: 'textVisible', text: 'Chose own Alpha' }],
    });
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const [finding] = session.findings;
  assert.equal(finding?.verification, 'Verified', finding?.verificationNote ?? JSON.stringify(session.events.at(-2)));
  assert.deepEqual(
    finding.repro.actions.map((action: ReplayAction) => action.do),
    ['goto', 'click', 'click'],
  );
});

test('a second try finds the list still open when the control does not tell its state', async (t) => {
  const { select, readChoice } = await openPage(
    t,
    `<button id="named" aria-haspopup="listbox" aria-controls="own">Named</button>
    <button id="unnamed" aria-haspopup="listbox">Unnamed</button>
    <script>
      makeDropdown(named, ${JSON.stringify(OWN_LIST)});
      makeDropdown(unnamed, ${JSON.stringify(OWN_LIST.replace('own', 'own2'))});
    </script>`,
  );
  await assert.rejects(select('#unnamed', 'Missing'), /Options: Alpha \| Beta/);
  await select('#unnamed', 'Beta');
  assert.equal(await readChoice(), 'Chose own Beta');
  await assert.rejects(select('#named', 'Missing'), /Options: Alpha \| Beta/);
  await select('#named', 'Alpha');
  assert.equal(await readChoice(), 'Chose own Alpha');
});

test('an option that leads to a sign-out is refused like a click on it', async (t) => {
  const { select, requests } = await openPage(
    t,
    `<button id="target" role="combobox" aria-expanded="false" aria-controls="own">Account</button>
    <script>makeDropdown(target, '<div role="listbox" id="own"><a role="option" href="/logout">Leave</a></div>')</script>`,
    { signInState: { cookies: [], origins: [] } },
  );
  await assert.rejects(select('#target', 'Leave'), /Signing out is blocked/);
  assert.ok(!requests.includes('/logout'), requests.join(' '));
});

test('a refusal lists the names that work, and marks the shortened ones', async (t) => {
  const long = 'Production database server in the northern region';
  const { tab, select, readChoice } = await openPage(
    t,
    `<select id="native"><option>${long}</option><option>${'very '.repeat(30)}long</option><option>opensesame99</option></select>
    <div id="custom" role="listbox"><div role="option" aria-label="Oslo, Norway" onclick="choose('Oslo')">Oslo</div>
      <div role="option">${long}</div><div role="option">It's "a": b</div><div role="option" aria-disabled="true">Off</div></div>`,
  );
  tab.mask.addSecret('opensesame99');
  await assert.rejects(select('#native', 'x'), (error: Error) => {
    assert.ok(error.message.includes(`Options: ${long} | very very`), error.message);
    assert.match(error.message, /very… \| \[masked\]$/);
    return error.message.length < 300;
  });
  await assert.rejects(select('#custom', 'Oslo'), {
    message: `No option "Oslo". Options: Oslo, Norway | ${long} | It's "a": b | Off`,
  });
  await select('#custom', 'Oslo, Norway');
  assert.equal(await readChoice(), 'Chose Oslo');
  await assert.rejects(select('#custom', 'Off'), /"Off" is disabled/);
});

test('a custom list gets the full two seconds to load', async (t) => {
  const { select, readChoice } = await openPage(
    t,
    `<button id="target" role="combobox" aria-expanded="false" aria-controls="own">Slow</button>
    <script>makeDropdown(target, ${JSON.stringify(OWN_LIST)}, 1500)</script>`,
  );
  await select('#target', 'Beta');
  assert.equal(await readChoice(), 'Chose own Beta');
});

test('choosing what is already chosen in a multi-select list keeps it chosen', async (t) => {
  const toggle = `onclick="this.setAttribute('aria-selected', String(this.getAttribute('aria-selected') !== 'true'))"`;
  const { tab, select } = await openPage(
    t,
    `<div id="list" role="listbox" aria-multiselectable="true">
      <div role="option" aria-selected="true" ${toggle}>Red</div><div role="option" aria-selected="false" ${toggle}>Blue</div></div>`,
  );
  await select('#list', 'Red');
  await select('#list', 'Blue');
  assert.equal(await tab.page.locator('[aria-selected=true]').count(), 2);
});
