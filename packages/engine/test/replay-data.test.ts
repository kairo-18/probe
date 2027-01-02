import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { Tester } from '@probe/contract';
import { accountIdOf, renameAccount, isGeneratedAddress } from '../src/shared/made-up-account.ts';
import { setup } from './helpers.ts';

/** An app that keeps what is sent to it: an address signs up once, and every order stays in the list. */
async function startShop(t: TestContext) {
  const app = { url: '', emails: [] as string[], refusals: 0, isFixed: false };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    const email = req.headers.cookie?.split('user=')[1];
    const show = (html: string) => res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
    if (req.url === '/signup' && req.method === 'POST') {
      const newEmail = form.get('email')!;
      if (app.emails.includes(newEmail)) {
        app.refusals++;
        return show('<h1>Address is taken</h1>');
      }
      app.emails.push(newEmail);
      return res.writeHead(302, { Location: '/orders', 'Set-Cookie': `user=${newEmail}; Path=/` }).end();
    }
    if (req.url === '/signup')
      return show(
        '<form method=post><label>Email<input name=email></label><label>Password<input type=password name=password></label><button>Join</button></form>',
      );
    if (req.url === '/board') {
      if (req.method === 'POST' && !app.isFixed) notes.push(form.get('note')!);
      return show(
        `<h1>Board</h1><ul>${notes.map((note) => `<li>${note}</li>`).join('')}</ul>
        <form method=post><label>Note<input name=note></label><button>Post</button></form>`,
      );
    }
    if (!email) return show('<h1>Shop</h1>');
    if (req.method === 'POST') orders.push(form.get('quantity')!);
    show(
      `<h1>Orders of ${email}</h1><table>${orders.map((quantity) => `<tr><td>${quantity}</td></tr>`).join('')}</table>
      <form method=post action=/orders><label>Quantity<input name=quantity></label><button>Order</button></form>`,
    );
  });
  const orders: string[] = [];
  const notes: string[] = [];
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing port');
  app.url = 'http://127.0.0.1:' + address.port;
  return app;
}

const refOf = (page: string, name: string) =>
  page
    .split('\n')
    .find((line) => line.includes(`"${name}"`) && line.includes('ref='))!
    .match(/ref=(\w+)/)![1];

test('a bug behind a sign-up replays with a new account each time, among the data of earlier replays', async (t) => {
  const app = await startShop(t);
  const { rpc, input, done } = await setup(t, async (call, _, prompt) => {
    if (prompt.startsWith('Continue testing')) return;
    const email = prompt.match(/[\w-]+@example\.com/)![0];
    let page = await call('open', { url: '/signup' });
    await call('type', { ref: refOf(page, 'Email'), value: email });
    await call('type', { ref: refOf(page, 'Password'), value: 'made-up-pass' });
    page = await call('click', { ref: refOf(page, 'Join') });
    page = await call('read_page');
    await call('type', { ref: refOf(page, 'Quantity'), value: '999' });
    await call('click', { ref: refOf(page, 'Order') });
    const bug = {
      title: 'Quantity has no limit',
      severity: 'High',
      expected: 'Refused',
      actual: 'Accepted',
      steps: ['Sign up', 'Order 999'],
      note: 'Accepted',
      from_step: 0,
      checks: [
        { type: 'elementText', target: { role: 'cell', name: '999' }, equals: '999' },
        { type: 'elementState', target: { role: 'cell', name: '999' }, state: 'visible' },
        { type: 'textVisible', text: 'Orders of ' + email },
      ],
    };
    assert.match(await call('report_bug', bug), /OK/);

    // This account exists already: its address must stay.
    page = await call('open', { url: '/signup' });
    await call('type', { ref: refOf(page, 'Email'), value: email });
    await call('click', { ref: refOf(page, 'Join') });
    const taken = { ...bug, title: 'Taken address is refused without help', from_step: 8, distinct: true };
    const answer = await call('report_bug', { ...taken, checks: [{ type: 'textVisible', text: 'Address is taken' }] });
    assert.match(answer, /OK/);
    await call('finish');
  });
  const target = { mode: 'url', url: app.url } as const;
  const { id } = await rpc('session.launch', {
    ...input,
    target,
    instructions: 'Try checkout and account flows, then order something',
  });
  const session = await done(id);
  assert.equal(session.endReason, 'completed', JSON.stringify(session.testers));
  for (const finding of session.findings)
    assert.equal(finding.verification, 'Verified', finding.title + ': ' + finding.verificationNote);
  assert.equal(session.findings.length, 2);
  assert.equal(new Set(app.emails).size, 4); // the tester and three replays
  assert.equal(app.refusals, 4);
  const again = await rpc('finding.verify', { id: session.findings[0]!.id, values: ['made-up-pass'] });
  assert.equal(again.verification, 'Verified', again.verificationNote ?? '');
});

test('data of earlier replays does not hide a bug, or make an unrelated check pass', async (t) => {
  const app = await startShop(t);
  const { rpc, input, done } = await setup(t, async (call, _, prompt) => {
    if (prompt.startsWith('Continue testing')) return;
    const page = await call('open', { url: '/board' });
    await call('type', { ref: refOf(page, 'Note'), value: 'spam' });
    await call('click', { ref: refOf(page, 'Post') });
    const report = (title: string, check: object) =>
      call('report_bug', {
        title,
        severity: 'High',
        expected: 'Refused',
        actual: 'Posted',
        steps: ['Post a note'],
        note: 'Posted',
        from_step: 0,
        checks: [check],
        distinct: true,
      });
    assert.match(await report('Spam is posted', { type: 'textVisible', text: 'spam' }), /OK/);
    assert.match(
      await report('Heading looks wrong', { type: 'elementText', target: { role: 'heading' }, equals: 'Board' }),
      /OK/,
    );
    await call('finish');
  });
  const target = { mode: 'url', url: app.url } as const;
  const { findings } = await done((await rpc('session.launch', { ...input, target })).id);
  const [spam, heading] = findings;
  assert.equal(spam?.verification, 'Verified', spam?.verificationNote ?? '');
  assert.equal(heading?.verification, 'Not verified');
  app.isFixed = true; // the old notes stay
  assert.equal((await rpc('finding.verify', { id: spam.id })).replays.reproduced, 0);
});

test('a repro that left out the sign-up gets it back, with a new account in each replay', async (t) => {
  const app = await startShop(t);
  const { rpc, input, done } = await setup(t, async (call, _, prompt) => {
    if (prompt.startsWith('Continue testing')) return;
    const email = prompt.match(/[\w-]+@example\.com/)![0];
    let page = await call('open', { url: '/signup' });
    await call('type', { ref: refOf(page, 'Email'), value: email });
    await call('click', { ref: refOf(page, 'Join') });
    page = await call('open', { url: '/orders' });
    await call('type', { ref: refOf(page, 'Quantity'), value: '999' });
    await call('click', { ref: refOf(page, 'Order') });
    const answer = await call('report_bug', {
      title: 'Quantity has no limit',
      severity: 'High',
      expected: 'Refused',
      actual: 'Accepted',
      steps: ['Order 999'],
      from_step: 3,
      checks: [{ type: 'elementText', target: { role: 'cell', name: '999' }, equals: '999' }],
    });
    assert.match(answer, /OK/);
    await call('finish');
  });
  const target = { mode: 'url', url: app.url } as const;
  const { id } = await rpc('session.launch', { ...input, target, instructions: 'Sign up and order something' });
  const session = await done(id);
  assert.equal(session.endReason, 'completed', JSON.stringify(session.testers));
  const [finding] = session.findings;
  assert.equal(finding?.verification, 'Verified', finding?.verificationNote ?? '');
  assert.equal(finding.repro.reportedFrom, 3);
  assert.equal(new Set(app.emails).size, 4); // the tester and three replays
  assert.equal(app.refusals, 0);
});

test('only the generated disposable email and its aliases follow the new identity', () => {
  const tester = { id: 'deadbeef-1234' } as Tester;
  const marker = accountIdOf(tester, 'Try account flows')!;
  assert.equal(marker, 'probedeadbeef');
  assert.equal(accountIdOf({ ...tester, signInAs: 'member' }, 'Register'), undefined);
  assert.equal(accountIdOf(tester, 'Sign up using owner@example.com'), undefined);
  assert.equal(accountIdOf(tester, 'Review existing accounts'), undefined);
  const address = marker + '+2@example.com';
  assert.ok(isGeneratedAddress(address, marker));
  for (const value of ['shopper@example.com', 'other' + address, marker + '@example.com.invalid', 'deadbeef', marker]) {
    assert.equal(isGeneratedAddress(value, marker), false);
    assert.equal(renameAccount({ value }, marker, 'badc0ffe').value, value);
  }
  const original = { value: address, text: 'User ' + address, path: '/user/' + address, notes: 'other' + address };
  const renewed = renameAccount(original, marker, 'badc0ffe');
  assert.deepEqual(renewed, {
    ...original,
    value: 'probebadc0ffe+2@example.com',
    text: 'User probebadc0ffe+2@example.com',
  });
  assert.equal(original.value, address);
});
