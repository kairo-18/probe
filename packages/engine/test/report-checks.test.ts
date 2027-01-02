import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import type { Finding } from '@probe/contract';
import { openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { verifyByReplay } from '../src/findings/replay-verification.ts';
import type { CallTool } from '../src/testing/scripted-harness.ts';
import { setup } from './helpers.ts';

const PAGE = `<h1>Shop</h1><p id=out></p>
  <button onclick="sessionStorage.cart=1;location='/filled'">Add</button>
  <button onclick="toast.textContent='Something broke';setTimeout(()=>toast.textContent='',600)">Fade</button>
  <div role=alert id=toast></div>
  <table><tr><td>Lamp</td><td>$5</td><td id=total></td></tr></table>
  <script>if(location.pathname=='/cart')total.textContent=sessionStorage.cart?'$0':'';
  if(location.pathname=='/filled')out.outerHTML='<h2>Filled</h2>';</script>`;

async function serveShop(t: TestContext) {
  const server = createServer((_, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(PAGE);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing port');
  return 'http://127.0.0.1:' + address.port;
}

/** Runs one tester with this script and returns what became of its session. */
async function runTester(t: TestContext, script: (call: CallTool) => Promise<void>) {
  const url = await serveShop(t);
  const { input, rpc, done } = await setup(t, script);
  const { id } = await rpc('session.launch', { ...input, target: { mode: 'url', url } });
  const session = await done(id);
  assert.equal(session.endReason, 'completed', JSON.stringify(session.testers));
  return session;
}

const REPORT = { title: 'Broken', severity: 'High', expected: 'Works', actual: 'Does not', steps: ['Do it'] };

async function click(call: CallTool, page: string, name: string) {
  return call('click', { ref: page.match(new RegExp(`button "${name}".*?ref=(\\w+)`))?.[1] });
}

test('a message that faded before the report is accepted, and the replays must see it themselves', async (t) => {
  const answers: string[] = [];
  const session = await runTester(t, async (call) => {
    await click(call, await call('open', { url: '/' }), 'Fade');
    await new Promise((resolve) => setTimeout(resolve, 900));
    const report = (checks: unknown[]) => call('report_bug', { ...REPORT, from_step: 0, checks });
    answers.push(await report([{ type: 'elementText', target: { role: 'alert' }, equals: 'Something broke' }]));
    answers.push(await report([{ type: 'textVisible', text: 'Something else' }]));
    answers.push(await report([{ type: 'textVisible', text: 'Something broke' }]));
    await call('finish');
    await call('finish');
  });
  assert.match(answers[0]!, /ERROR[\s\S]*was shown after the last action: use \{"type":"textVisible"/);
  assert.match(answers[1]!, /ERROR[\s\S]*Copy visible text/);
  assert.match(answers[2]!, /OK/);
  assert.equal(session.findings.length, 1);
  assert.equal(session.findings[0]!.verification, 'Verified', JSON.stringify(session.findings[0]));
});

test('a message counts only until the next action', async (t) => {
  let answer = '';
  const session = await runTester(t, async (call) => {
    await click(call, await call('open', { url: '/' }), 'Fade');
    await new Promise((resolve) => setTimeout(resolve, 900));
    await call('reload');
    answer = await call('report_bug', {
      ...REPORT,
      from_step: 0,
      checks: [{ type: 'textVisible', text: 'Something broke' }],
    });
    await call('finish');
    await call('finish');
  });
  assert.match(answer, /ERROR/);
  assert.equal(session.findings.length, 0);
});

test('a check may fit one of several elements, and a repro without its first steps is completed', async (t) => {
  const session = await runTester(t, async (call) => {
    await click(call, await call('open', { url: '/' }), 'Add');
    const page = await call('open', { url: '/cart' });
    const checks = [{ type: 'elementText', target: { role: 'cell' }, equals: '$0' }];
    const answer = await call('report_bug', { ...REPORT, from_step: Number(page.match(/^Step (\d+)/)?.[1]), checks });
    assert.match(answer, /OK/, answer);
    await call('finish');
    await call('finish');
  });
  const finding = session.findings[0]!;
  assert.equal(finding.verification, 'Verified', JSON.stringify(finding));
  assert.deepEqual(finding.replays, { planned: 3, completed: 3, reproduced: 3 });
  assert.deepEqual(finding.repro.checks, [{ type: 'elementText', target: { role: 'cell' }, equals: '$0' }]);
  assert.deepEqual(
    finding.repro.actions.map((action) => action.do),
    ['goto', 'click', 'goto'],
  );
});

test('earlier steps never rescue a claim about requests or about what was there all along', async (t) => {
  const session = await runTester(t, async (call) => {
    await call('open', { url: '/' });
    await click(call, await call('open', { url: '/' }), 'Add');
    await call('open', { url: '/cart' });
    const twoVisits = { type: 'requestCount', method: 'GET', path: '/', min: 2 };
    const total = { type: 'elementText', target: { css: '#total' }, equals: '$0' };
    // True for the tester, who opened "/" twice, but only once since the step it names.
    await call('report_bug', { ...REPORT, from_step: 0, checks: [twoVisits, total] });
    await call('report_bug', { ...REPORT, title: 'Loads twice', from_step: 3, checks: [twoVisits] }).then((answer) =>
      assert.match(answer, /ERROR/),
    );
    await call('report_bug', {
      ...REPORT,
      title: 'Wrong heading',
      from_step: 3,
      checks: [{ type: 'textVisible', text: 'Shop' }],
    });
    await call('finish');
    await call('finish');
  });
  const [honest, always] = session.findings;
  assert.equal(honest!.verification, 'Verified', JSON.stringify(honest));
  assert.equal(always!.verification, 'Not verified', JSON.stringify(always));
  assert.equal(always!.repro.reportedFrom, undefined);
});

test('requests from before the reported steps do not count in a completed repro', async (t) => {
  const targetUrl = await serveShop(t);
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const verify = async (min: number) => {
    const add = { do: 'click', target: { role: 'button', name: 'Add' } } as const;
    const actions = ['/cart', '/', add, '/cart'].map((step) =>
      typeof step === 'string' ? { do: 'goto' as const, path: step } : step,
    );
    const checks = [
      { type: 'elementText', target: { css: '#total' }, equals: '$0' },
      { type: 'requestCount', method: 'GET', path: '/cart', min },
    ];
    const finding = {
      repro: { actions: actions.slice(3), checks },
      replays: { planned: 3, completed: 0, reproduced: 0 },
      viewport: { w: 800, h: 600 },
    } as unknown as Finding;
    return verifyByReplay((options) => openTab(browser, options), {
      finding,
      targetUrl,
      localOnly: true,
      instructions: '',
      actions: actions.slice(3),
      longerRepro: { actions, maskedActions: actions, reportedFrom: 3 },
      onProgress: () => {},
      signal: new AbortController().signal,
    });
  };
  const once = await verify(1);
  assert.equal(once.verification, 'Verified', JSON.stringify(once));
  assert.equal(once.repro.actions.length, 4);
  // "/cart" is opened twice in all, but only once in the reported steps.
  const twice = await verify(2);
  assert.equal(twice.verification, 'Not reproduced', JSON.stringify(twice));
  assert.equal(twice.repro.actions.length, 1);
});

test('checks that only name the page are questioned once, then accepted', async (t) => {
  const answers: string[] = [];
  const session = await runTester(t, async (call) => {
    await click(call, await call('open', { url: '/' }), 'Add');
    const checks = [
      { type: 'urlMatches', pattern: '/filled' },
      { type: 'textVisible', text: 'Filled' },
    ];
    for (let attempt = 0; attempt < 2; attempt++)
      answers.push(await call('report_bug', { ...REPORT, from_step: 0, checks }));
    await call('finish');
  });
  assert.match(answers[0]!, /ERROR[\s\S]*only show that this page was reached/);
  assert.match(answers[1]!, /OK/);
  assert.equal(session.findings.length, 1);
});

test('stored shorter steps omit exploration and a recheck clears obsolete replay evidence', async (context) => {
  const url = await serveShop(context);
  const { input, rpc, done } = await setup(context, async (call) => {
    await click(call, await call('open', { url: '/' }), 'Add');
    const page = await call('open', { url: '/cart?token=private' });
    await click(call, page, 'Fade');
    const checks = [{ type: 'textVisible', text: 'Something broke' }];
    await call('report_bug', { ...REPORT, from_step: Number(page.match(/^Step (\d+)/)?.[1]), checks });
    await call('finish');
    await call('finish');
  });
  const { id } = await rpc('session.launch', { ...input, target: { mode: 'url', url } });
  const session = await done(id);
  const finding = session.findings[0]!;
  assert.equal(finding.verification, 'Verified');
  assert.deepEqual(finding.shorterSteps, ['Open /cart', 'click “Fade”']);
  assert.deepEqual(finding.steps, REPORT.steps);
  assert.ok(session.events.some((event) => event.target === 'Add'));
  const again = await rpc('finding.verify', { id: finding.id });
  assert.equal(again.verification, 'Verified');
  assert.equal(again.shorterSteps, undefined);
  assert.equal((await rpc('session.get', { id })).findings[0]!.shorterSteps, undefined);
});
