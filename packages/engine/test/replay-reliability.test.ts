import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import type { Finding, ReplayAction } from '@probe/contract';
import { openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { verifyByReplay } from '../src/findings/replay-verification.ts';
import { toMarkdown, exportFindings } from '../src/findings/export-findings.ts';

const start: ReplayAction = { do: 'goto', path: '/' };
const cart: ReplayAction = {
  do: 'click',
  target: { role: 'link', name: 'cart', css: '#cart' },
  readyWithinMs: 3500,
  fromRoute: '/',
};
const link = '<a href="#done" id="cart" onclick="out.textContent=\'defect\'">cart</a>';

async function fixture(context: TestContext, html: (visit: number) => string) {
  const browser = await launchBrowser();
  const writes: string[] = [];
  let visits = 0;
  const site = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    if (request.method === 'POST') writes.push(request.url!);
    if (request.url === '/conflict') response.statusCode = 409;
    response.end(request.url === '/' ? '<p id="out"></p>' + html(++visits) : '');
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  context.after(async () => {
    site.closeAllConnections();
    site.close();
    await browser.close();
  });
  const targetUrl = 'http://127.0.0.1:' + (site.address() as { port: number }).port;
  async function verify(actions: ReplayAction[], planned = 1, wasVerified = false, setup?: ReplayAction[]) {
    const finding = {
      path: '/',
      steps: ['Original steps'],
      evidence: ['Original evidence'],
      title: 'Cart',
      expected: 'works',
      actual: 'broken',
      viewport: { w: 390, h: 844 },
      repro: { actions, checks: [{ type: 'textVisible', text: 'defect' }] },
      replays: { planned, completed: 0, reproduced: 0 },
      wasVerified,
    } as unknown as Finding;
    return verifyByReplay((options) => openTab(browser, options), {
      targetUrl,
      finding,
      actions,
      longerRepro: setup
        ? { actions: [...setup, ...actions], maskedActions: [...setup, ...actions], reportedFrom: setup.length }
        : undefined,
      instructions: '',
      localOnly: true,
      onProgress: () => {},
      signal: new AbortController().signal,
    });
  }
  return { verify, writes };
}

test('a mobile cart covered beyond two seconds becomes actionable without resubmitting Add', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => `
  <button onclick="fetch('/add?token=private',{method:'POST'}); cover.hidden=false;setTimeout(()=>cover.hidden=true,4010)">Add</button>
  ${link}<div hidden id="cover" style="position:fixed;inset:0"></div>
  <script>if(innerWidth!==390||innerHeight!==844)cart.remove()</script>`,
  );
  const finding = await verify([
    start,
    { do: 'click', target: { role: 'button', name: 'Add' } },
    { ...cart, readyWithinMs: 3909 },
  ]);
  assert.equal(finding.verification, 'Verified', finding.verificationNote ?? '');
  assert.deepEqual(writes, ['/add?token=private']);
});

test('a stale CSS match cannot replace the named action or turn a blocked replay into a fix', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => `<a id="cart" href="#" onclick="fetch('/wrong',{method:'POST'})">Other</a>
    <progress></progress><script>fetch('/secret?token=private')</script>`,
  );
  const result = await verify([start, { ...cart, readyWithinMs: 0 }], 1, true);
  assert.equal(result.verification, 'Replay blocked');
  assert.match(result.verificationNote!, /Step 2 of 2, click "cart": expected control missing while loading.*GET 200/);
  assert.doesNotMatch(result.verificationNote!, /secret|private|token/);
  assert.deepEqual(writes, []);
});

test('only a uniquely matching control can resolve duplicate names', async (context) => {
  const { verify } = await fixture(context, () => '<a href="#">cart</a>' + link);
  assert.equal((await verify([start, cart])).verification, 'Verified');
  const result = await verify([start, { do: 'click', target: { role: 'link', name: 'cart' } }]);
  assert.equal(result.verification, 'Replay blocked');
  assert.match(result.verificationNote!, /ambiguous/);
});

test('same-page earlier evidence must agree across planned runs and adds no writes', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => link + `<button onclick="fetch('/save',{method:'POST'})">Save</button>`,
  );
  const save: ReplayAction = { do: 'click', target: { role: 'button', name: 'Save' }, readyWithinMs: 2000 };
  const result = await verify([start, cart, save], 3);
  assert.equal(result.verification, 'Verified');
  assert.equal(result.shorterSteps?.length, 2);
  assert.equal(result.repro.actions.length, 3);
  assert.deepEqual(result.steps, ['Original steps']);
  assert.deepEqual(result.evidence, ['Original evidence']);
  assert.equal(writes.length, 3);
  assert.match(toMarkdown(result), /Shorter replay/);
  assert.match(
    exportFindings([result], 'JSON', () => {
      throw Error();
    }),
    /shorterSteps/,
  );
  const rapid = await verify([start, cart, { ...save, readyWithinMs: 100 }]);
  assert.equal(rapid.shorterSteps, undefined);
  assert.equal(writes.length, 4);
});

test('a completed negative replay differs from a blocked one and a previously verified fix', async (context) => {
  const { verify } = await fixture(context, (visit) => (visit === 1 ? link : '<a href="#">cart</a>'));
  assert.equal((await verify([start, cart], 3)).verification, 'Intermittent');
  assert.equal((await verify([start, cart])).verification, 'Not reproduced');
  assert.equal((await verify([start, cart], 1, true)).verification, 'No longer reproduces');
});

test('a disabled Register and an intercepted cart click have distinct blocked-step evidence', async (context) => {
  const { verify } = await fixture(context, (visit) =>
    visit === 1 ? '<button disabled>Register</button>' : link + '<div style="position:fixed;inset:0"></div>',
  );
  const register = await verify([
    start,
    { do: 'click', target: { role: 'button', name: 'Register' }, readyWithinMs: 0 },
  ]);
  assert.match(register.verificationNote!, /Register.*disabled/);
  const covered = await verify([start, { ...cart, readyWithinMs: 0 }]);
  assert.match(covered.verificationNote!, /cart.*covered/);
});

test('a later route must arrive before acting on its control, even if an earlier page has the same name', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => `<a href="#" id="cart" onclick="fetch('/wrong',{method:'POST'})">cart</a>
  <script>setTimeout(()=>{location.hash='/next';cart.onclick=()=>{out.textContent='defect';return false}},450)</script>`,
  );
  const result = await verify([start, { ...cart, fromRoute: '/#/next' }]);
  assert.equal(result.verification, 'Verified', result.verificationNote ?? '');
  assert.deepEqual(writes, []);
});

test('an earlier stopping point that fails even once is withheld', async (context) => {
  const { verify } = await fixture(
    context,
    (visit) =>
      (visit === 2 ? '<a href="#">cart</a>' : link) + `<button onclick="out.textContent='defect'">Show</button>`,
  );
  const result = await verify(
    [start, cart, { do: 'click', target: { role: 'button', name: 'Show' }, readyWithinMs: 2000 }],
    3,
  );
  assert.equal(result.verification, 'Verified');
  assert.equal(result.shorterSteps, undefined);
});

test('a failed check after a submission never sends the write again through a longer setup', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => `<button onclick="fetch('/register',{method:'POST'})">Register</button>`,
  );
  const result = await verify([start, { do: 'click', target: { role: 'button', name: 'Register' } }], 1, false, [
    start,
  ]);
  assert.equal(result.verification, 'Not reproduced');
  assert.deepEqual(writes, ['/register']);
});

test('the verified reported suffix omits earlier exploration and never replays its writes', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => `
    <button onclick="fetch('/unrelated',{method:'POST'})">Unrelated</button>
    <input id="pass" type="password">
    <a href="#done" id="cart" onclick="out.textContent='defect';fetch('/cart',{method:'POST'})">cart</a>`,
  );
  const exploration: ReplayAction[] = [start, { do: 'click', target: { role: 'button', name: 'Unrelated' } }];
  const actions: ReplayAction[] = [
    start,
    { do: 'fill', target: { css: '#pass' }, value: 'private-value' },
    { ...cart, readyWithinMs: 75 },
  ];
  const original = structuredClone(actions);
  const result = await verify(actions, 3, false, exploration);
  assert.equal(result.verification, 'Verified');
  assert.deepEqual(result.replays, { planned: 3, completed: 3, reproduced: 3 });
  assert.deepEqual(result.shorterSteps, ['Open /', 'fill', 'click “cart”']);
  assert.deepEqual(writes, ['/cart', '/cart', '/cart']);
  assert.deepEqual(result.repro.actions, original);
  assert.deepEqual(result.steps, ['Original steps']);
  assert.doesNotMatch(toMarkdown(result), /Unrelated|private-value|#pass/);
});

test('a blocked suffix cannot advertise a reduction or trigger a second submission', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => `
    <button onclick="fetch('/save',{method:'POST'})">Save</button><a href="#">cart</a><a href="#">cart</a>`,
  );
  const result = await verify(
    [
      start,
      { do: 'click', target: { role: 'button', name: 'Save' } },
      { do: 'click', target: { role: 'link', name: 'cart' } },
    ],
    1,
    true,
    [start],
  );
  assert.equal(result.verification, 'Replay blocked');
  assert.equal(result.shorterSteps, undefined);
  assert.deepEqual(writes, ['/save']);
});

test('a shorter reported journey requires every planned replay on the original page', async (context) => {
  const { verify } = await fixture(context, (visit) => (visit === 2 ? '<a href="#">cart</a>' : link));
  const result = await verify([start, cart], 3, false, [start]);
  assert.equal(result.verification, 'Intermittent');
  assert.equal(result.shorterSteps, undefined);
  const other = await fixture(context, () => link.replace('#done', '#/different'));
  const changed = await other.verify([start, cart], 1, false, [start]);
  assert.equal(changed.shorterSteps, undefined);
});

test('an unmarked registration conflict blocks replay without replacing the address or retrying', async (context) => {
  const { verify, writes } = await fixture(
    context,
    () => `<input id="email">
    <button onclick="fetch(email.value==='person@example.com'?'/conflict':'/changed',{method:'POST'})">Join</button>`,
  );
  const result = await verify(
    [
      start,
      { do: 'fill', target: { css: '#email' }, value: 'person@example.com' },
      { do: 'click', target: { role: 'button', name: 'Join' } },
      { ...cart, fromRoute: '/welcome', readyWithinMs: 0 },
    ],
    1,
    false,
    [start],
  );
  assert.equal(result.verification, 'Replay blocked');
  assert.match(result.verificationNote!, /Submission conflict.*unchanged.*POST 409/);
  assert.doesNotMatch(result.verificationNote!, /person|example/);
  assert.deepEqual(writes, ['/conflict']);
});

test('blocked-step diagnostics share CSS narrowing for duplicate-name controls while preserving ambiguity refusal', async (context) => {
  const { verify } = await fixture(context, (visit) => {
    if (visit === 1)
      return '<button id="other-submit">Submit</button><button id="target-submit" disabled>Submit</button>';
    if (visit === 2)
      return '<a href="#" id="other-cart">cart</a>' + link + '<div style="position:fixed;inset:0;z-index:10"></div>';
    return '<button class="dup" disabled>Submit</button><button class="dup" disabled>Submit</button>';
  });

  // 1. Narrowed duplicate-name control that is disabled reports "control disabled", not "ambiguous control".
  const disabledResult = await verify([
    start,
    { do: 'click', target: { role: 'button', name: 'Submit', css: '#target-submit' }, readyWithinMs: 0 },
  ]);
  assert.equal(disabledResult.verification, 'Replay blocked');
  assert.match(disabledResult.verificationNote!, /Submit.*control disabled/);
  assert.doesNotMatch(disabledResult.verificationNote!, /ambiguous/);

  // 2. Narrowed duplicate-name control that is covered reports "control covered", not "ambiguous control".
  const coveredResult = await verify([start, { ...cart, readyWithinMs: 0 }]);
  assert.equal(coveredResult.verification, 'Replay blocked');
  assert.match(coveredResult.verificationNote!, /cart.*control covered/);
  assert.doesNotMatch(coveredResult.verificationNote!, /ambiguous/);

  // 3. Duplicate-name controls whose CSS still matches multiple controls (or uses :nth-) preserve ambiguity refusal.
  const stillAmbiguous = await verify([
    start,
    { do: 'click', target: { role: 'button', name: 'Submit', css: '.dup' }, readyWithinMs: 0 },
  ]);
  assert.equal(stillAmbiguous.verification, 'Replay blocked');
  assert.match(stillAmbiguous.verificationNote!, /ambiguous control/);

  const nthAmbiguous = await verify([
    start,
    { do: 'click', target: { role: 'button', name: 'Submit', css: 'button:nth-child(2)' }, readyWithinMs: 0 },
  ]);
  assert.equal(nthAmbiguous.verification, 'Replay blocked');
  assert.match(nthAmbiguous.verificationNote!, /ambiguous control/);
});
