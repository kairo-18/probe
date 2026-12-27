import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test, { type TestContext } from 'node:test';
import { setup } from './helpers.ts';

const SECRET = 'The answers are all here';

async function serveSiteWithGuide(t: TestContext) {
  let guideHits = 0;
  const server = createServer((req, res) => {
    const path = decodeURIComponent(req.url!.split('?')[0]!).toLowerCase();
    if (path.includes('guide')) {
      guideHits++;
      return res.end(SECRET);
    }
    if (path === '/moved') return res.writeHead(302, { Location: '/assets/guide.html' }).end();
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<h1>Shop</h1><p id=out></p><a href="/assets/guide.html">Guide</a>
      <a href="/assets/guide.html" target=_blank>Guide in a new tab</a>
      <button onclick="fetch('/assets/guide.html').then(r=>r.text()).then(t=>{out.textContent=t})">Load guide</button>
      <button onclick="document.body.append(Object.assign(document.createElement('iframe'),{src:'/assets/guide.html'}))">Frame</button>
      <button onclick="out.textContent='Broken'">Buy</button>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing port');
  return { url: 'http://127.0.0.1:' + address.port, countGuideHits: () => guideHits };
}

test('a blocked path cannot be read by any route, and the rest of the site still works', async (t) => {
  const site = await serveSiteWithGuide(t);
  const results: string[] = [];
  const { input, rpc, done } = await setup(t, async (call) => {
    const open = async (url: string) => {
      const page = await call('open', { url });
      results.push(page);
      return page;
    };
    for (const name of ['link "Guide"', 'Guide in a new tab', 'Load guide', 'Frame']) {
      const page = await open('/');
      const ref = page
        .split('\n')
        .find((line) => line.includes(name))
        ?.match(/ref=(\w+)/)?.[1];
      assert.ok(ref, name);
      results.push(await call('click', { ref }), await call('read_page'));
    }
    for (const path of ['/assets/guide.html', '/Assets/%67uide.html?a=1', '/assets//guide.html#x', '/moved'])
      assert.match(await open(path), /ERROR/, path);
    const page = await open('/');
    await call('click', { ref: page.match(/button "Buy".*?ref=(\w+)/)?.[1] });
    results.push(
      await call('report_bug', {
        title: 'Buying shows an error',
        severity: 'High',
        expected: 'Bought',
        actual: 'Broken',
        steps: ['Press Buy'],
        from_step: Number(page.match(/^Step (\d+)/)?.[1]),
        checks: [{ type: 'textVisible', text: 'Broken' }],
      }),
    );
    await call('finish');
    await call('finish');
  });
  const { id } = await rpc('session.launch', {
    ...input,
    target: { mode: 'url', url: site.url },
    blockedPaths: ['/assets/guide.html'],
  });
  const session = await done(id);
  assert.equal(site.countGuideHits(), 0);
  assert.doesNotMatch(results.join('\n') + JSON.stringify(session), new RegExp(SECRET));
  assert.equal(session.findings[0]?.verification, 'Verified', JSON.stringify(session.findings));
});
