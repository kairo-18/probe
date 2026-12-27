import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionTarget } from '@probe/contract';
import { setup } from './helpers.ts';
import { findTokens, keepStateOfSite } from '../src/browser/browser-state.ts';
import { isSignOut } from '../src/safety/sign-out-controls.ts';
import { decrypt, encrypt } from '../src/sign-in/encryption.ts';

const TOKEN = 'cookie-token-1234567890';
const STORED_TOKEN = 'storage-token-abcdefghijklmnopqrstuvwxyz';

const LOGIN_PAGE = `<h1>Sign in</h1><form method=post action=/login>
  <label>Password<input type=password name=password></label><button>Sign in</button></form>`;
const ORDERS_PAGE = `<h1>Orders</h1><p id=token></p><button onclick="count.textContent = 'Total -1'">Add order</button>
  <p id=count>Total 0</p><button onclick="location = '/logout'">Log out</button><a href=/logout>Leave</a>
  <script>localStorage.token ??= '${STORED_TOKEN}'; token.textContent = 'Token ' + localStorage.token</script>`;

/** An app whose every page needs a sign-in. The test can end the sign-ins on its side. */
async function startMemberApp(t: TestContext) {
  const app = { url: '', acceptsToken: true, signOuts: 0 };
  const server = createServer((req, res) => {
    const isSignedIn = app.acceptsToken && req.headers.cookie?.includes(TOKEN);
    const redirect = (Location: string, headers = {}) => res.writeHead(302, { Location, ...headers }).end();
    if (req.url === '/login' && req.method === 'POST')
      return redirect('/orders', { 'Set-Cookie': `session=${TOKEN}; HttpOnly; Path=/` });
    if (req.url === '/logout') app.signOuts++;
    if (req.url !== '/login' && !isSignedIn) return redirect('/login');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(req.url === '/login' ? LOGIN_PAGE : ORDERS_PAGE);
  });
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

type Probe = Awaited<ReturnType<typeof setup>>;

async function signInAndSave({ rpc, signInPage }: Probe, url: string) {
  await rpc('signIn.open', { target: { mode: 'url', url } });
  const page = await signInPage();
  assert.equal(await page.evaluate(() => navigator.webdriver), false); // Google refuses an automated browser
  await page.getByLabel('Password').fill('hunter2');
  await page.getByRole('button').click();
  await page.getByText('Orders').waitFor();
  return rpc('signIn.save', {});
}

const refOf = (page: string, name: string) =>
  page
    .split('\n')
    .find((line) => line.includes(name) && line.includes('ref='))
    ?.match(/ref=(\w+)/)?.[1];

test('testers and replays start with the saved sign-in and cannot end it', async (t) => {
  const app = await startMemberApp(t);
  const probe = await setup(t, async (call, _, prompt) => {
    if (prompt.startsWith('Continue testing')) return; // may arrive just after finish
    assert.match(prompt, /already signed in/);
    const page = await call('open', { url: '/orders' });
    assert.match(page, /Add order/);
    assert.doesNotMatch(page, new RegExp(STORED_TOKEN));
    assert.match(await call('click', { ref: refOf(page, 'Log out') }), /Signing out is blocked/);
    assert.match(await call('click', { ref: refOf(page, 'Leave') }), /Signing out is blocked/);
    assert.match(await call('open', { url: '/logout' }), /Signing out is blocked/);
    await call('open', { url: '/orders' });
    await call('click', { ref: refOf(await call('read_page'), 'Add order') });
    const report = await call('report_bug', {
      title: 'Total goes negative',
      severity: 'High',
      expected: 'Total 1',
      actual: 'Total -1',
      steps: ['Open orders', 'Add an order'],
      note: 'Negative total',
      from_step: 4,
      checks: [{ type: 'textVisible', text: 'Total -1' }],
    });
    assert.match(report, /OK/);
    await call('finish');
  });
  const { rpc, input, done, dataDir } = probe;
  const project = await signInAndSave(probe, app.url);
  assert.ok(project.signInSavedAt);

  const target: SessionTarget = { mode: 'url', url: app.url };
  const { command } = await rpc('session.plan', { ...input, target, useSignIn: true });
  assert.match(command, /--signed-in/);
  const { id } = await rpc('session.launch', { ...input, target, useSignIn: true });
  const session = await done(id);
  assert.equal(session.endReason, 'completed', JSON.stringify(session.testers));
  assert.equal(session.projectId, project.id);
  assert.equal(session.findings[0]?.verification, 'Verified', JSON.stringify(session.findings));
  assert.equal(app.signOuts, 0);
  assert.doesNotMatch(JSON.stringify(session), new RegExp(`${TOKEN}|${STORED_TOKEN}`));
  for (const file of readdirSync(dataDir).filter((name) => name.startsWith('probe.db')))
    assert.ok(!readFileSync(join(dataDir, file)).includes(TOKEN), file);

  const findingId = session.findings[0].id;
  assert.equal((await rpc('finding.verify', { id: findingId })).verification, 'Verified');
  const elsewhere = app.url.replace('127.0.0.1', 'localhost');
  await assert.rejects(rpc('finding.verify', { id: findingId, url: elsewhere }), /only works on/);

  // An expired sign-in must not make a bug look fixed.
  app.acceptsToken = false;
  await assert.rejects(rpc('finding.verify', { id: findingId }), /no longer works/);
  const finding = (await rpc('session.get', { id })).findings[0]!;
  assert.equal(finding.verification, 'Verification error');

  const expired = await done((await rpc('session.launch', { ...input, target, useSignIn: true })).id);
  assert.equal(expired.endReason, 'error');
  assert.match(expired.testers[0]!.statusReason ?? '', /^The saved sign-in no longer works/);
  assert.equal(expired.events.length, 0);
});

test('the sign-in window saves only a finished sign-in', async (t) => {
  const app = await startMemberApp(t);
  const probe = await setup(t, async (call) => {
    await call('finish');
  });
  const { rpc, input, signInPage } = probe;
  const target: SessionTarget = { mode: 'url', url: app.url };
  await assert.rejects(rpc('session.launch', { ...input, target, useSignIn: true }), /no saved sign-in/);
  await assert.rejects(rpc('signIn.save', {}), /window is closed/);

  const { projects } = await rpc('app.bootstrap', {});
  await rpc('settings.update', { patch: { localOnly: true } });
  await assert.rejects(rpc('signIn.open', { target: { mode: 'url', url: 'https://1.1.1.1' } }), /Local addresses/);
  assert.deepEqual((await rpc('app.bootstrap', {})).projects, projects);

  const { id: projectId } = await rpc('signIn.open', { target });
  await assert.rejects(rpc('signIn.save', {}), /still the sign-in page/);
  await (await signInPage()).goto('about:blank');
  await assert.rejects(rpc('signIn.save', {}), /Go back to/);
  const closed = rpc('signIn.closed', {});
  await (await signInPage()).close();
  await closed;
  await assert.rejects(rpc('signIn.save', {}), /window is closed/);

  await rpc('signIn.open', { target });
  await rpc('signIn.cancel', {});
  await assert.rejects(rpc('signIn.save', {}), /window is closed/);

  const saved = await signInAndSave(probe, app.url);
  assert.equal(saved.id, projectId);
  const kept = await rpc('project.update', { id: projectId, patch: { name: 'Orders' } });
  assert.ok(kept.signInSavedAt);
  const moved = await rpc('project.update', { id: projectId, patch: { url: 'http://localhost:1' } });
  assert.equal(moved.signInSavedAt, null);
  assert.equal((await rpc('signIn.remove', { projectId })).signInSavedAt, null);
});

test('cancelling reaches a window that waits for the previous one to close', async (t) => {
  const app = await startMemberApp(t);
  const { rpc } = await setup(t, async (call) => {
    await call('finish');
  });
  const target: SessionTarget = { mode: 'url', url: app.url };
  await rpc('signIn.open', { target });
  const reopened = assert.rejects(rpc('signIn.open', { target }), /cancelled/);
  await new Promise((resolve) => setImmediate(resolve)); // the address check comes first
  await rpc('signIn.cancel', {});
  await reopened;
  await assert.rejects(rpc('signIn.save', {}), /window is closed/);
  const profiles = readdirSync(tmpdir()).filter((name) => name.startsWith(`probe-sign-in-${process.pid}-`));
  assert.deepEqual(profiles, []);

  // Of two requests at once, the last one wins, and one cancel ends it.
  const replaced = assert.rejects(rpc('signIn.open', { target }), /cancelled|abort/i);
  await rpc('signIn.open', { target });
  await replaced;
  await rpc('signIn.cancel', {});
  await assert.rejects(rpc('signIn.save', {}), /window is closed/);
});

test('what is kept of a browser, and what counts as signing out', () => {
  const cookie = (domain: string, value = 'x') => ({
    domain,
    value,
    name: 'session',
    path: '/',
    expires: -1,
    httpOnly: true,
    secure: true,
    sameSite: 'Lax' as const,
  });
  const domainsKept = (siteUrl: string, ...domains: string[]) =>
    keepStateOfSite({ cookies: domains.map((domain) => cookie(domain)), origins: [] }, siteUrl).cookies.map(
      ({ domain }) => domain,
    );
  assert.deepEqual(
    domainsKept('https://app.example.com', '.example.com', 'api.example.com', '.google.com', 'notexample.com'),
    ['.example.com', 'api.example.com'],
  );
  assert.deepEqual(domainsKept('http://127.0.0.1:3000', '127.0.0.1', '10.0.0.1'), ['127.0.0.1']);
  assert.deepEqual(domainsKept('http://localhost:3000', 'localhost', 'example.com'), ['localhost']);

  const uuid = '6f1c2d3e-1111-4222-8333-444455556666';
  const localStorage = [
    { name: 'theme', value: 'dark' },
    { name: 'cart', value: uuid },
    { name: 'auth', value: `{"token":"${STORED_TOKEN}"}` },
  ];
  const origins = [{ origin: 'http://localhost', localStorage }];
  assert.deepEqual(findTokens({ cookies: [cookie('localhost', TOKEN), cookie('localhost', 'en')], origins }), [
    TOKEN,
    STORED_TOKEN,
  ]);

  for (const name of ['Log out', 'Logout', 'Sign out of all devices', 'SIGN-OFF']) assert.ok(isSignOut(name), name);
  for (const address of ['/logout', 'http://a.test/auth/sign_out?next=/']) assert.ok(isSignOut('', address), address);
  for (const name of ['Log outcome', 'Check out', 'Sign in', 'Blog output']) assert.ok(!isSignOut(name), name);
  assert.ok(!isSignOut('', '/blog/logout-explained'));

  const key = Buffer.alloc(32, 1);
  const encrypted = encrypt('secret é', key, 'project');
  assert.equal(decrypt(encrypted, key, 'project'), 'secret é');
  assert.throws(() => decrypt(encrypted, key, 'other project'));
  assert.throws(() => decrypt(encrypted, Buffer.alloc(32, 2), 'project'));
});
