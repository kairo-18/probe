import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionTarget, Strategy } from '@probe/contract';
import { setup } from './helpers.ts';
import { findTokens, keepStateOfSite } from '../src/browser/browser-state.ts';
import { isSignOut } from '../src/safety/sign-out-controls.ts';
import { Store } from '../src/storage/store.ts';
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
  const server = createServer(async (req, res) => {
    const user = app.acceptsToken && req.headers.cookie?.match(new RegExp(`${TOKEN}-(\\w+)`))?.[1];
    const redirect = (Location: string, headers = {}) => res.writeHead(302, { Location, ...headers }).end();
    if (req.url === '/login' && req.method === 'POST') {
      // The password says who signs in.
      let form = '';
      for await (const chunk of req) form += chunk;
      const password = new URLSearchParams(form).get('password');
      return redirect('/orders', { 'Set-Cookie': `session=${TOKEN}-${password}; HttpOnly; Path=/` });
    }
    if (req.url === '/logout') app.signOuts++;
    if (req.url !== '/login' && !user) return redirect('/login');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    if (req.url === '/login') return res.end(LOGIN_PAGE);
    // The bug: members can open the page of admins.
    res.end(
      req.url === '/admin'
        ? `<h1>All customers, shown to ${user}</h1><p>Support key ${TOKEN}-boss</p>`
        : `<p>Hello ${user}</p>` + ORDERS_PAGE,
    );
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

async function signInAndSave({ rpc, signInPage }: Probe, url: string, name?: string, password = 'hunter2') {
  await rpc('signIn.open', { target: { mode: 'url', url }, name });
  const page = await signInPage();
  assert.equal(await page.evaluate(() => navigator.webdriver), false); // Google refuses an automated browser
  await page.getByLabel('Password').fill(password);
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
  assert.deepEqual(
    project.signIns.map((user) => user.name),
    ['User 1'],
  );

  const target: SessionTarget = { mode: 'url', url: app.url };
  const { command } = await rpc('session.plan', { ...input, target, signInAs: ['User 1'] });
  assert.match(command, /--as='User 1'/);
  const { id } = await rpc('session.launch', { ...input, target, signInAs: ['User 1'] });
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

  const expired = await done((await rpc('session.launch', { ...input, target, signInAs: ['User 1'] })).id);
  assert.equal(expired.endReason, 'error');
  assert.match(expired.testers[0]!.statusReason ?? '', /^The saved sign-in of User 1 no longer works/);
  assert.equal(expired.events.length, 0);
});

test('the sign-in window saves only a finished sign-in', async (t) => {
  const app = await startMemberApp(t);
  const probe = await setup(t, async (call) => {
    await call('finish');
  });
  const { rpc, input, signInPage } = probe;
  const target: SessionTarget = { mode: 'url', url: app.url };
  await assert.rejects(rpc('session.launch', { ...input, target, signInAs: ['User 1'] }), /no saved sign-in/);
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
  assert.equal(kept.signIns.length, 1);
  const moved = await rpc('project.update', { id: projectId, patch: { url: 'http://localhost:1' } });
  assert.deepEqual(moved.signIns, []);
});

test('testers work at the same time as different users, and a bug replays as the user that found it', async (t) => {
  const app = await startMemberApp(t);
  const bothReady = Promise.withResolvers<void>();
  const greetings: string[] = [];
  const probe = await setup(t, async (call, { title }, prompt) => {
    if (prompt.startsWith('Continue testing')) return;
    const isAdmin = prompt.includes('signed in as "Admin"');
    assert.match(prompt, isAdmin ? /Otis as "Member"/ : /Wren as "Admin"/, title);
    const page = await call('open', { url: '/orders' });
    const [, greeted] = page.match(/Hello (\w+)/)!;
    assert.equal(greeted, isAdmin ? 'boss' : 'worker');
    greetings.push(greeted);
    if (greetings.length === 2) bothReady.resolve();
    await bothReady.promise; // neither may wait for the other to finish
    if (!isAdmin) {
      const adminPage = await call('open', { url: '/admin' });
      assert.match(adminPage, /Support key \[masked\]/); // the token of the other user
      const report = await call('report_bug', {
        title: 'Members can open the admin page',
        severity: 'High',
        expected: 'Refused',
        actual: 'All customers are listed',
        steps: ['Open the admin page'],
        note: 'Visible to members',
        from_step: 1, // nothing but the page that should be refused
        checks: [{ type: 'textVisible', text: 'shown to worker' }],
      });
      assert.match(report, /OK/);
    }
    await call('finish');
  });
  const { rpc, input, done } = probe;
  const target: SessionTarget = { mode: 'url', url: app.url };
  await signInAndSave(probe, app.url, 'Admin', 'boss');
  const { signIns, id: projectId } = await signInAndSave(probe, app.url, 'Member', 'worker');
  assert.deepEqual(
    signIns.map((user) => user.name),
    ['Admin', 'Member'],
  );

  const users = ['admin', 'member']; // whatever the case, for the command line
  await assert.rejects(rpc('session.launch', { ...input, target, signInAs: users }), /at least 2 testers/);
  await assert.rejects(rpc('session.launch', { ...input, target, signInAs: ['Guest'] }), /no saved sign-in for Guest/);
  await assert.rejects(
    rpc('session.launch', { ...input, target, testers: 2, signInAs: ['Admin', 'admin'] }),
    /^Error: Name each user once$/,
  );
  await assert.rejects(rpc('signIn.open', { target, name: 'a,b' }), /without commas/);

  const session = await done((await rpc('session.launch', { ...input, target, testers: 2, signInAs: users })).id);
  assert.equal(session.endReason, 'completed', JSON.stringify(session.testers));
  assert.deepEqual(
    session.testers.map((tester) => tester.signInAs),
    ['Admin', 'Member'],
  );
  assert.equal(greetings.length, 2);
  assert.doesNotMatch(JSON.stringify(session), new RegExp(TOKEN));
  const finding = session.findings[0]!;
  assert.equal(finding.signInAs, 'Member');
  assert.equal(finding.verification, 'Verified', JSON.stringify(finding));
  assert.match((await rpc('finding.agentPrompt', { ids: [finding.id] })).text, /signed in as Member/);

  // A saved check runs as that user too, and does not pass when the user is gone.
  await rpc('regression.save', { id: finding.id, expectedText: 'Forbidden' });
  const runCheck = async () => (await rpc('regression.run', { id: finding.id })).regression?.lastRun?.status;
  assert.equal(await runCheck(), 'Bug present');

  // Signing in again keeps the user. Removing one leaves the other, and its findings can no longer be replayed.
  const renewed = await signInAndSave(probe, app.url, 'member', 'worker');
  assert.deepEqual(
    renewed.signIns.map(({ id, name }) => ({ id, name })),
    signIns.map(({ id, name }) => ({ id, name })),
  );
  const remaining = await rpc('signIn.remove', { projectId, userId: signIns[1]!.id });
  assert.deepEqual(
    remaining.signIns.map((user) => user.name),
    ['Admin'],
  );
  await assert.rejects(rpc('finding.verify', { id: finding.id }), /was removed/);
  assert.equal(await runCheck(), 'Needs review');
  // The same name may now be another account: replaying as that would make the bug look fixed.
  await signInAndSave(probe, app.url, 'Member', 'boss');
  await assert.rejects(rpc('finding.verify', { id: finding.id }), /was removed/);
});

test('a save that takes a while does not outlive what it was for', async (t) => {
  const app = await startMemberApp(t);
  const { rpc, signInPage } = await setup(t, async () => {});
  const signInTo = async (url: string) => {
    const { id } = await rpc('signIn.open', { target: { mode: 'url', url } });
    const page = await signInPage();
    await page.getByLabel('Password').fill('boss');
    await page.getByRole('button').click();
    await page.getByText('Orders').waitFor();
    return id;
  };
  const usersOf = async (id: string) =>
    (await rpc('app.bootstrap', {})).projects.find((project) => project.id === id)!.signIns.length;

  const id = await signInTo(app.url);
  await Promise.allSettled([rpc('signIn.save', {}), rpc('signIn.save', {})]);
  assert.equal(await usersOf(id), 1);

  await signInTo(app.url);
  const saving = assert.rejects(rpc('signIn.save', {}), /address of the project has changed/);
  await rpc('project.update', { id, patch: { url: 'http://localhost:1' } });
  await saving;
  assert.equal(await usersOf(id), 0);
  await rpc('signIn.cancel', {});
});

test('what is dismissed for one user can be reported for another', async (t) => {
  const app = await startMemberApp(t);
  const refusals: string[] = [];
  const probe = await setup(t, async (call, _, prompt) => {
    if (prompt.startsWith('Continue testing')) return;
    await call('open', { url: '/orders' });
    await call('open', { url: '/admin' });
    const report = {
      title: 'Customers are listed',
      severity: 'High',
      expected: 'Refused',
      actual: 'Listed',
      steps: ['Open the admin page'],
      note: 'Listed',
      from_step: 0,
      checks: [{ type: 'textVisible', text: 'All customers' }],
    };
    const answer = await call('report_bug', report).catch(String);
    if (!answer.includes('OK')) {
      refusals.push(answer);
      refusals.push(await call('report_bug', { ...report, distinct: true }).catch(String));
    }
    await call('finish').catch(() => {});
  });
  const { rpc, input, done } = probe;
  const target: SessionTarget = { mode: 'url', url: app.url };
  await signInAndSave(probe, app.url, 'Admin', 'boss');
  await signInAndSave(probe, app.url, 'Member', 'worker');
  const runAs = async (name: string) => done((await rpc('session.launch', { ...input, target, signInAs: [name] })).id);

  const { findings } = await runAs('Admin');
  await rpc('finding.triage', { id: findings[0]!.id, triage: 'dismissed' });
  assert.equal((await runAs('Admin')).findings.length, 0);
  assert.match(refusals.join(), /Already known.*Already known/s);
  refusals.length = 0;
  assert.equal((await runAs('Member')).findings[0]?.signInAs, 'Member');
  assert.match(refusals[0]!, /found as "Admin"/);
});

test('every user gets a tester, and does not keep the same strategy', async (t) => {
  const { rpc, input } = await setup(t, async () => {});
  const planned = async (testers: number, strategies: Strategy[], signInAs: string[]) => {
    const plan = await rpc('session.plan', { ...input, testers, strategies, signInAs });
    return plan.testers.map((tester) => `${tester.strategy} ${tester.signInAs}`);
  };
  assert.deepEqual(await planned(4, ['functional', 'edge-cases'], ['A', 'B']), [
    'functional A',
    'edge-cases B',
    'functional B',
    'edge-cases A',
  ]);
  const sixth = await planned(6, ['functional', 'edge-cases', 'responsive'], ['A', 'B', 'C']);
  assert.equal(new Set(sixth).size, 6);
  assert.deepEqual(await planned(2, ['functional'], []), ['functional undefined', 'functional undefined']);
});

test('testers that sign up get an account of their own', async (t) => {
  const prompts: string[] = [];
  const { rpc, input, done } = await setup(t, async (call, _, prompt) => {
    if (prompt.startsWith('Continue testing')) return;
    prompts.push(prompt);
    await call('finish');
  });
  const emailsFor = async (instructions: string) => {
    prompts.length = 0;
    await done((await rpc('session.launch', { ...input, testers: 2, instructions })).id);
    return new Set(prompts.flatMap((prompt) => prompt.match(/[\w-]+@example\.com/g) ?? []));
  };
  assert.equal((await emailsFor('Sign up as a seller and list an item')).size, 2);
  assert.equal((await emailsFor('Try registering, then creating accounts for each role')).size, 2);
  assert.equal((await emailsFor('Book a trip')).size, 0);
});

test('a sign-in from before users had names still works, also for old sessions', (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'probe-test-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  new Store(dataDir, () => {}).close();
  const database = new DatabaseSync(join(dataDir, 'probe.db'));
  const put = (table: string, id: string, sid: string, value: unknown) =>
    database.prepare(`INSERT INTO ${table} VALUES(?,?,?,0)`).run(id, sid, JSON.stringify(value));
  const url = 'http://localhost';
  put('projects', 'saved', '', { id: 'saved', url, signInSavedAt: 5 });
  put('projects', 'plain', '', { id: 'plain', url });
  put('signins', 'saved', '', 'encrypted');
  put('sessions', 'old', 'old', {
    id: 'old',
    projectId: 'saved',
    isSignedIn: true,
    endedAt: null, // an older engine was still running it
    testers: [{ id: 't', status: 'done' }],
  });
  database.close();

  const store = new Store(dataDir, () => {});
  try {
    assert.deepEqual(store.get('projects', 'saved').signIns, [{ id: 'saved', name: 'User 1', savedAt: 5 }]);
    assert.deepEqual(store.get('projects', 'plain').signIns, []);
    assert.equal(store.findSignIn('saved'), 'encrypted');
    assert.equal(store.get('sessions', 'old').testers[0]!.signInAs, 'User 1');
    assert.equal(store.get('sessions', 'old').testers[0]!.signInId, 'saved');

    // An older engine, still running, renews the sign-in and later removes it.
    const admin = { id: 'a', name: 'Admin', savedAt: 6 };
    store.updateProject('saved', (project) => ({ ...project, signIns: [...project.signIns, admin] }));
    const writeAsOlderEngine = (signInSavedAt: number | null) =>
      store.saveProject(Object.assign(store.get('projects', 'saved'), { signInSavedAt }));
    writeAsOlderEngine(7);
    assert.deepEqual(store.get('projects', 'saved').signIns, [{ id: 'saved', name: 'User 1', savedAt: 7 }, admin]);
    writeAsOlderEngine(null);
    assert.deepEqual(store.get('projects', 'saved').signIns, [admin]);
    writeAsOlderEngine(8);

    assert.throws(() =>
      store.updateProject('saved', () => {
        store.saveSignIn('orphan', 'encrypted');
        throw Error('Disk full');
      }),
    );
    assert.equal(store.findSignIn('orphan'), null);
    store.removeProject('saved');
    assert.equal(store.findSignIn('saved'), null);
  } finally {
    store.close();
  }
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

test('multiuser blocked replay diagnostics and screenshots mask sibling users across initial verify and recheck and fail closed when masks are unavailable', async (t) => {
  const adminToken = 'admin-secret-cookie-token-987654321';
  const memberToken = 'member-secret-cookie-token-123456789';
  let disableAction = false;
  const adminPageCookies: string[] = [];

  const server = createServer(async (req, res) => {
    const cookie = req.headers.cookie ?? '';
    const who = cookie.includes(adminToken) ? 'admin' : cookie.includes(memberToken) ? 'member' : null;
    if (req.url === '/login' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const password = new URLSearchParams(body).get('password');
      const tok = password === 'boss' ? adminToken : memberToken;
      return res.writeHead(302, { Location: '/orders', 'Set-Cookie': `session=${tok}; HttpOnly; Path=/` }).end();
    }
    if (req.url !== '/login' && !who) return res.writeHead(302, { Location: '/login' }).end();
    res.writeHead(200, { 'Content-Type': 'text/html' });
    if (req.url === '/login') return res.end(LOGIN_PAGE);
    if (req.url === '/admin') {
      adminPageCookies.push(cookie);
      const disabledAttr = disableAction ? 'disabled' : '';
      return res.end(
        `<!doctype html><html><body style="margin:0;background:#ffffff;color:#000000">
          <h1>Admin panel for ${who}</h1>
          <div id="leak" style="position:fixed;top:0;left:0;width:360px;height:140px;font-size:24px;background:#ffffff;color:#000000">${adminToken}</div>
          <div style="height:160px"></div>
          <button id="act" ${disabledAttr} onclick="out.textContent='leaked'">Inspect ${adminToken}</button>
          <p id="out"></p>
        </body></html>`,
      );
    }
    res.end(`<h1>Orders for ${who}</h1><a href="/admin">Open admin</a>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const appUrl = 'http://127.0.0.1:' + (server.address() as { port: number }).port;

  const probe = await setup(t, async (call, _, prompt) => {
    if (prompt.startsWith('Continue testing')) return;
    const isAdmin = prompt.includes('signed in as "Admin"');
    await call('open', { url: '/orders' });
    if (!isAdmin) {
      const page = await call('open', { url: '/admin' });
      assert.doesNotMatch(page, new RegExp(adminToken));
      const ref = refOf(page, 'Inspect');
      assert.ok(ref, page);
      await call('click', { ref });
      disableAction = true; // Next replay (initial verification & recheck) blocks on the disabled button containing adminToken!
      const report = await call('report_bug', {
        title: 'Member can trigger admin action',
        severity: 'Critical',
        expected: 'Refused',
        actual: 'Action executed',
        steps: ['Open /admin', 'Click Inspect'],
        note: 'Leaked',
        from_step: 1,
        checks: [{ type: 'textVisible', text: 'leaked' }],
      });
      assert.match(report, /OK/, report);
    }
    await call('finish');
  });
  const { rpc, input, done, dataDir } = probe;
  const target: SessionTarget = { mode: 'url', url: appUrl };
  await signInAndSave(probe, appUrl, 'Admin', 'boss');
  const { id: projectId, signIns } = await signInAndSave(probe, appUrl, 'Member', 'worker');
  const adminSignInId = signIns.find((user) => user.name === 'Admin')!.id;

  const session = await done(
    (await rpc('session.launch', { ...input, target, testers: 2, signInAs: ['Admin', 'Member'] })).id,
  );
  assert.equal(session.endReason, 'completed', JSON.stringify(session.testers));
  const finding = session.findings[0]!;
  assert.equal(finding.signInAs, 'Member');
  assert.equal(finding.verification, 'Replay blocked');
  assert.match(finding.verificationNote ?? '', /control disabled/);
  assert.doesNotMatch(finding.verificationNote ?? '', new RegExp(adminToken));
  assert.doesNotMatch(finding.verificationNote ?? '', new RegExp(memberToken));
  assert.ok(finding.replayScreenshot, 'expected blocked-step screenshot on initial verify');
  // Sign-in isolation: every /admin request used Member's cookie only, never Admin's.
  assert.ok(adminPageCookies.length >= 2);
  for (const header of adminPageCookies) {
    assert.ok(header.includes(memberToken));
    assert.ok(!header.includes(adminToken));
  }

  // Verify the saved JPEG actually masks the #leak element containing Admin's token with dark gray (#333), not white.
  const shotPath = join(dataDir, 'recordings', session.id, finding.replayScreenshot);
  const initialJpeg = readFileSync(shotPath);
  assert.ok(initialJpeg.length > 500);
  // Check top-left region brightness via an isolated helper page rendering the JPEG on a canvas.
  const verifyMaskingColor = async (jpeg: Buffer) => {
    const { launchBrowser } = await import('../src/browser/launch-browser.ts');
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      const dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
      return await page.evaluate(async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0);
        const [r, g, b] = ctx.getImageData(40, 40, 1, 1).data;
        return { r: r!, g: g!, b: b!, width: img.width, height: img.height };
      }, dataUrl);
    } finally {
      await browser.close();
    }
  };
  const initialPixel = await verifyMaskingColor(initialJpeg);
  assert.ok(initialPixel.r < 90 && initialPixel.g < 90 && initialPixel.b < 90, JSON.stringify(initialPixel));

  // Recheck (finding.verify) after session ended must also mask Admin's sibling token in diagnostic and screenshot.
  const rechecked = await rpc('finding.verify', { id: finding.id });
  assert.equal(rechecked.verification, 'Replay blocked');
  assert.doesNotMatch(rechecked.verificationNote ?? '', new RegExp(adminToken));
  assert.ok(rechecked.replayScreenshot);
  const recheckPixel = await verifyMaskingColor(
    readFileSync(join(dataDir, 'recordings', session.id, rechecked.replayScreenshot)),
  );
  assert.ok(recheckPixel.r < 90 && recheckPixel.g < 90 && recheckPixel.b < 90, JSON.stringify(recheckPixel));

  // Fail closed: removing sibling user Admin makes Admin's masks unavailable, so recheck refuses rather than leaking.
  await rpc('signIn.remove', { projectId, userId: adminSignInId });
  await assert.rejects(rpc('finding.verify', { id: finding.id }), /was removed/);
  const failedClosed = (await rpc('session.get', { id: session.id })).findings[0]!;
  assert.equal(failedClosed.verification, 'Verification error');
  assert.equal(failedClosed.replayScreenshot, undefined);
  assert.doesNotMatch(failedClosed.verificationNote ?? '', new RegExp(adminToken));
});
