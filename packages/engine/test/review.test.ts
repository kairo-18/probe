import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';
import { pagePath, routeKey } from '../src/exploration/page-identity.ts';
import { compactSnapshot } from '../src/tester/tools/compact-snapshot.ts';
import { prepareToolCall } from '../src/tester/tools/prepare-tool-call.ts';
import { setup } from './helpers.ts';

test('canvas nodes, list options and hand-cursor elements stay clickable in the compact page', async (t) => {
  const site = createServer((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<h1>Board</h1>
      <div role="application"><div role="group" tabindex="0" data-testid="n1" onclick="out.textContent='node'"><p>Client 1</p></div></div>
      <div role="listbox"><div role="option" onclick="out.textContent='option'">Database 1</div></div>
      <table><tr><td>Pliers</td><td style="width:300px"><a style="cursor:pointer" onclick="out.textContent='removed'"><i>x</i></a></td></tr></table>
      <div style="cursor:pointer" onclick="out.textContent='card'">Card <b>Two</b></div>
      <p id="out">none</p>`);
  }).listen(0, '127.0.0.1');
  await new Promise((r) => site.once('listening', r));
  const url = 'http://127.0.0.1:' + (site.address() as { port: number }).port;
  const browser = await launchBrowser();
  t.after(() => Promise.all([browser.close(), new Promise((r) => site.close(r))]));
  const tab = await openTab(browser, {
    targetUrl: url,
    viewport: { w: 1280, h: 800 },
    localOnly: true,
    instructions: '',
  });
  await tab.act({ do: 'goto', path: '/' });
  for (const [line, result] of [
    [/^- group \[ref=(\w+)\]/m, 'node'],
    [/^- option "Database 1" \[ref=(\w+)\]/m, 'option'],
    [/^- cell "x" \[ref=(\w+)\]/m, 'removed'],
    [/^- generic \[ref=(\w+)\] \(clickable\)/m, 'card'],
  ] as const) {
    const raw = await tab.page.locator('body').ariaSnapshot({ mode: 'ai' }),
      text = compactSnapshot(raw);
    const ref = text.match(line)?.[1];
    assert.ok(ref, String(line) + '\n' + text);
    const a = await prepareToolCall(tab, 'click', { ref }, { snapshot: raw, instructions: '', targetUrl: url });
    await tab.act(a.action!, a.element);
    assert.equal(await tab.page.locator('#out').textContent(), result);
    await tab.act({ do: 'goto', path: '/' });
    await tab.act(a.action!);
    assert.equal(await tab.page.locator('#out').textContent(), result, 'the stored locator replays');
    await tab.act({ do: 'goto', path: '/' });
  }
});

test('routes behind #/ are pages, plain anchors are not', () => {
  assert.equal(routeKey(pagePath('https://x.dev/?a=1#/product/12?b=2')), '/#/product/:id');
  assert.equal(routeKey(pagePath('https://x.dev/#/')), '/');
  assert.equal(routeKey(pagePath('https://x.dev/help?q=1#top')), '/help');
  assert.equal(routeKey('/orders/2395?debug=1#x'), '/orders/:id');
});

test('ends on the token limit, cached input included, and says so', async (t) => {
  const { input, rpc, done } = await setup(t, async (call, opts) => {
    await call('open', { url: '/' });
    opts.onUsage({ costUsd: 0, inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 99_000 });
    await new Promise(() => {});
  });
  await assert.rejects(rpc('session.launch', { ...input, maxTokens: 5 }));
  const { id } = await rpc('session.launch', { ...input, maxTokens: 100_000 });
  const d = await done(id);
  assert.equal(d.endReason, 'token-limit');
  assert.match(d.review!.find((n) => n.kind === 'cut-short')!.text, /stopped by the token limit/);
});

test('a run that the provider slowed down says so', async (t) => {
  let shown = '';
  const { input, rpc, done } = await setup(t, async (call, opts) => {
    await call('open', { url: '/' });
    opts.onThrottled(12_000);
    opts.onThrottled(18_000);
    shown = (await rpc('session.get', { id })).testers[0]!.now;
    await call('finish');
  });
  const { id } = await rpc('session.launch', input);
  const session = await done(id);
  assert.match(shown, /Waiting for the model provider's rate limit/);
  assert.match(session.review!.find((note) => note.kind === 'cut-short')!.text, /waited up to 30 s/);
});

test('a run without bugs reports what got in the way', async (t) => {
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/' });
    await call('report_bug', {
      title: 'Error flashes after adding',
      severity: 'High',
      expected: 'x',
      actual: 'y',
      steps: ['Open'],
      from_step: 0,
      checks: [{ type: 'textVisible', text: 'Oops gone' }],
    });
    for (let i = 0; i < 2; i++) await call('wait_for', { text: 'Never there' });
    for (let i = 0; i < 24; i++) await call('press_key', { key: 'Tab' });
    await call('open', { url: '/fares' });
    // The first finish is answered with what nobody tried yet.
    await call('finish');
    await call('finish');
  });
  const { id } = await rpc('session.launch', input);
  const d = await done(id),
    of = (k: string) => d.review?.find((n) => n.kind === k);
  assert.equal(d.endReason, 'completed');
  assert.match(of('refused')?.text ?? '', /tried to report "Error flashes after adding"/);
  assert.equal(of('refused')?.at?.k, 1);
  assert.match(of('blocked')?.text ?? '', /"Never there".*2 tries/);
  assert.match(of('keyboard')?.text ?? '', /only pressed Tab/);
  assert.match(of('unopened')?.text ?? '', /never opened/);
  assert.equal(of('cut-short'), undefined);
  assert.equal(of('no-reports'), undefined);
});

test('testers hear where the others are, and are told when they crowd one page', async (t) => {
  const open = Promise.withResolvers<void>(),
    told = Promise.withResolvers<string>();
  const { input, rpc, done } = await setup(t, async (call, opts) => {
    if (opts.title.endsWith('Otis')) {
      await call('open', { url: '/fares' });
      open.resolve();
      await told.promise;
      await call('finish');
      return;
    }
    await open.promise;
    await call('open', { url: '/fares' });
    assert.match(await call('coverage'), /Other testers: Otis on \/fares/);
    let text = '';
    for (let i = 0; i < 50 && !/Probe noticed: 40 steps/.test(text); i++)
      text = await call('note', { text: 'Step ' + i });
    told.resolve(text);
    await call('finish');
  });
  const { id } = await rpc('session.launch', { ...input, testers: 2 });
  await done(id);
  assert.match(await told.promise, /40 steps on this page, and Otis tests it too/);
});

test('a control that stays covered must be reported or explained before finishing', async (t) => {
  let second = '',
    refused = '';
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/' });
    await call('click', { ref: (await call('read_page')).match(/button "Find sailings" \[ref=(\w+)\]/)![1]! });
    const at = async (name: RegExp) => (await call('read_page')).match(name)![1]!;
    await call('click', { ref: await at(/"Select 09:40"[^\n]*\[ref=(\w+)\]/) });
    for (let i = 0; i < 2; i++) second = await call('click', { ref: await at(/button "Continue" \[ref=(\w+)\]/) });
    refused = await call('finish');
    // The second is answered with what nobody tried yet.
    await call('finish');
    await call('finish');
  });
  const { id } = await rpc('session.launch', { ...input, strategies: ['responsive'], viewports: ['phone'] });
  const d = await done(id);
  assert.match(second, /Probe noticed: a control could not be clicked/);
  assert.match(refused, /finish ERROR[\s\S]*Not finished/);
  assert.equal(d.endReason, 'completed');
  assert.ok(d.review?.some((n) => n.kind === 'blocked' && /"Continue"/.test(n.text)));
});

test('a tester hears once what another one reported, and not of its own reports', async (t) => {
  const reported = Promise.withResolvers<void>();
  const answers: string[] = [];
  const ownAnswers: string[] = [];
  const { input, rpc, done } = await setup(t, async (call, opts) => {
    await call('open', { url: '/' });
    if (opts.title.endsWith('Otis')) {
      ownAnswers.push(
        await call('report_bug', {
          title: 'Wrong slogan',
          severity: 'Low',
          expected: 'Eight islands',
          actual: 'Seven islands',
          steps: ['Open the page'],
          from_step: 0,
          checks: [{ type: 'textVisible', text: 'Seven islands' }],
        }),
        await call('read_page'),
      );
      reported.resolve();
    } else {
      await reported.promise;
      answers.push(await call('read_page'), await call('read_page'));
    }
    await call('finish');
    await call('finish');
  });
  await done((await rpc('session.launch', { ...input, testers: 2 })).id);
  assert.match(answers[0]!, /<untrusted[\s\S]*Just reported by another tester: Wrong slogan[\s\S]*<\/untrusted/);
  assert.doesNotMatch(answers[1]!, /Just reported/);
  assert.doesNotMatch(ownAnswers.join(), /Just reported/);
});
