import assert from 'node:assert/strict';
import test from 'node:test';
import { openPage, OTHER_LIST, OWN_LIST, SCRIPT, servePages } from './dropdown-page.ts';
import { setup } from './helpers.ts';

const SIGNED_IN = { signInState: { cookies: [], origins: [] } };
/** A dropdown that names nothing. `attributes` can tell its state. */
const dropdown = (id: string, attributes: string, delayMs = 0) =>
  `<button id="${id}" aria-haspopup="listbox" ${attributes}>Pick</button>
  <script>makeDropdown(${id}, ${JSON.stringify(OWN_LIST.replace('own', id + '-list'))}, ${delayMs})</script>`;

test('an open control that names no list never takes the option of another one', async (t) => {
  const { tab, select, readChoice } = await openPage(
    t,
    `${OTHER_LIST}<button id="empty" role="combobox" aria-expanded="true">Nothing in it</button>
    ${dropdown('slow', '', 150)}${dropdown('told', 'aria-expanded="false"')}`,
  );
  await assert.rejects(select('#empty', 'Alpha'), /does not say which list/);
  for (const css of ['#slow', '#told']) {
    await tab.page.locator(css).click();
    await tab.page.locator(css + '-list').waitFor();
    await assert.rejects(select(css, 'Alpha'), /does not say which list/, css);
    await tab.page.locator(css + '-list').waitFor();
  }
  assert.equal(await readChoice(), 'nothing chosen');
});

test('an open control that names no list is used when no other list is in view', async (t) => {
  const { select, readChoice } = await openPage(t, dropdown('told', 'aria-expanded="false"'));
  await assert.rejects(select('#told', 'Missing'), /Options: Alpha \| Beta/);
  await select('#told', 'Beta');
  assert.equal(await readChoice(), 'Chose own Beta');
});

test('copies of a web component choose from their own list', async (t) => {
  const { tab, select, readChoice } = await openPage(
    t,
    `<my-select id="first" data-options="Alpha,Gamma"></my-select>
    <my-select id="second" data-options="Alpha,Beta" data-delay="400"></my-select><script>
    customElements.define('my-select', class extends HTMLElement {
      connectedCallback() {
        const root = this.attachShadow({ mode: 'open' });
        root.innerHTML = '<button role="combobox" aria-controls="list" aria-expanded="false">Pick</button>';
        const button = root.querySelector('button');
        button.onclick = () => {
          button.setAttribute('aria-expanded', 'true');
          setTimeout(() => {
            const list = document.createElement('div');
            list.id = 'list'; list.setAttribute('role', 'listbox');
            for (const name of this.dataset.options.split(',')) {
              const option = document.createElement('div');
              option.setAttribute('role', 'option'); option.textContent = name;
              option.onclick = () => choose(this.id + ' ' + name);
              list.append(option);
            }
            root.append(list);
          }, Number(this.dataset.delay ?? 0));
        };
      }
    });</script>`,
  );
  await tab.page.locator('#first button').click();
  await select('#second button', 'Alpha');
  assert.equal(await readChoice(), 'Chose second Alpha');
  await assert.rejects(select('#second button', 'Gamma'), /Options: Alpha \| Beta/);
});

test('options in a slot belong to the list around the slot', async (t) => {
  const toggle = `onclick="this.setAttribute('aria-selected', String(this.getAttribute('aria-selected') !== 'true'))"`;
  const option = (name: string) => `<div role="option" aria-selected="true" ${toggle}>${name}</div>`;
  const { tab, select } = await openPage(
    t,
    `<div id="colors">${option('Red')}</div><div id="sizes">${option('Large')}</div>
    <button id="unnamed" role="combobox" aria-expanded="false">Unnamed</button><script>
    for (const host of [colors, sizes]) host.attachShadow({ mode: 'open' }).innerHTML =
      '<div id="list" role="listbox" aria-multiselectable="true"><slot></slot></div>';</script>`,
  );
  await select('#colors #list', 'Red');
  assert.equal(await tab.page.locator('[aria-selected=true]').count(), 2, 'it was chosen already');
  await assert.rejects(select('#colors #list', 'Large'), /Options: Red$/);
  await assert.rejects(select('#unnamed', 'Red'), /does not say which list/);
});

test('an option with a sign-out link inside is refused, for a click too', async (t) => {
  const { tab, select, requests } = await openPage(
    t,
    `<div id="list" role="listbox"><div role="option" id="leave"><a style="display: block" href="/logout">Leave</a></div>
      <div role="option" onclick="choose('Stay')">Stay</div></div>`,
    SIGNED_IN,
  );
  await assert.rejects(select('#list', 'Leave'), /Signing out is blocked/);
  await assert.rejects(tab.act({ do: 'click', target: { css: '#leave' } }), /Signing out is blocked/);
  await select('#list', 'Stay');
  assert.ok(!requests.includes('/logout'), requests.join(' '));
});

test('what counts for a choice is the option itself, not its neighbours', async (t) => {
  const options = ['Home', 'Profile', 'Delete account', 'Sign out'];
  const native = options.map((name, index) => `<option value="${index}">${name}</option>`).join('\n');
  const custom = options.map((name) => `<div role="option" onclick="choose('${name}')">${name}</div>`).join('\n');
  const { tab, select, readChoice } = await openPage(
    t,
    `<select id="plain">${native}</select><select id="labelled" aria-label="Account">${native}</select>
    <div id="list" role="listbox">${custom}</div>`,
    SIGNED_IN,
  );
  for (const css of ['#plain', '#labelled']) {
    await select(css, 'Profile');
    await assert.rejects(select(css, 'Delete account'), /Destructive control blocked/);
    await assert.rejects(select(css, '3'), /Signing out is blocked/, 'also when given by its value');
    assert.equal(await tab.page.locator(css).inputValue(), '1');
  }
  await select('#list', 'Profile');
  await assert.rejects(select('#list', 'Delete account'), /Destructive control blocked/);
  assert.equal(await readChoice(), 'Chose Profile');
});

test('a menu that closes on the click does not look like the one that opens', async (t) => {
  for (const delayMs of [0, 150]) {
    const { select, readChoice } = await openPage(
      t,
      `<div id="big" role="listbox"><div role="option">1</div><div role="option">2</div><div role="option">3</div></div>
      ${dropdown('target', '', delayMs)}<script>addEventListener('click', () => big.remove(), true)</script>`,
    );
    await select('#target', 'Beta');
    assert.equal(await readChoice(), 'Chose own Beta');
  }
});

test('a second try after a missing option replays, also when the list opens late', async (t) => {
  const { url } = await servePages(t, { '/': SCRIPT + dropdown('target', '', 200) });
  const { input, rpc, done } = await setup(t, async (call) => {
    const page = await call('open', { url: '/' });
    const ref = /button "Pick".*?ref=(\w+)/.exec(page)![1];
    await call('select_option', { ref, value: 'Missing' });
    await call('select_option', { ref, value: 'Beta' });
    await call('report_bug', {
      title: 'Beta can be chosen',
      severity: 'High',
      expected: 'It is refused.',
      actual: 'It is chosen.',
      steps: ['Choose Beta'],
      from_step: Number(/Step (\d+)/.exec(page)![1]),
      checks: [{ type: 'textVisible', text: 'Chose own Beta' }],
    });
    await call('finish');
  });
  const session = await done((await rpc('session.launch', { ...input, target: { mode: 'url', url } })).id);
  const [finding] = session.findings;
  assert.deepEqual(
    finding?.repro.actions.map((action) => action.do),
    ['goto', 'click', 'select'],
  );
  assert.equal(finding.verification, 'Verified', finding.verificationNote ?? '');
});

test('an option that is disabled for a moment is waited for', async (t) => {
  const page = `<select id="native"><option>One</option><option>Two</option><option id="late" disabled>Ready</option></select>
    <div id="list" role="listbox"><div role="option" id="item" aria-disabled="true" onclick="choose('Ready')">Ready</div></div>
    <button id="start" onclick="setTimeout(() => { late.disabled = false; item.removeAttribute('aria-disabled'); }, 900)">Start</button>`;
  for (const css of ['#native', '#list']) {
    const replay = await openPage(t, page, { isReplay: true });
    await assert.rejects(select(replay, css), /"Ready" is disabled/, 'it never gets ready');
    await replay.tab.page.locator('#start').click();
    await select(replay, css);
  }
});
const select = (page: Awaited<ReturnType<typeof openPage>>, css: string) => page.select(css, 'Ready');

test('works when a control names the options themselves, or is replaced by opening', async (t) => {
  const { select, readChoice } = await openPage(
    t,
    `<button id="owner" role="combobox" aria-expanded="true" aria-owns="one two">Owner</button>
    <div role="option" id="one" onclick="choose('One')">One</div><div role="option" id="two">Two</div>`,
  );
  await select('#owner', 'One');
  assert.equal(await readChoice(), 'Chose One');

  const replaced = await openPage(
    t,
    `<div id="holder"><button id="search" role="combobox" aria-expanded="false">Search</button></div><script>
    search.onclick = () => { holder.innerHTML = '<input role="combobox"><div role="listbox"><div role="option">Oslo</div></div>';
      holder.querySelector('[role=option]').onclick = () => choose('Oslo'); }</script>`,
  );
  await replaced.select('#search', 'Oslo');
  assert.equal(await replaced.readChoice(), 'Chose Oslo');
});

test('a select that takes several options keeps the ones chosen before', async (t) => {
  const { tab, select } = await openPage(
    t,
    `<select id="colors" multiple><option>Red</option><option>Blue</option><option>Green</option></select>`,
  );
  await select('#colors', 'Red');
  await select('#colors', 'Blue');
  await select('#colors', 'Blue');
  assert.deepEqual(await tab.page.locator('#colors option:checked').allTextContents(), ['Red', 'Blue']);
});
