import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BugCheck, Severity } from '@probe/contract';
import { setup, startSkerry } from './helpers.ts';

const truth = JSON.parse(readFileSync(new URL('../../../fixtures/skerry/bugs.json', import.meta.url), 'utf8')).bugs as {
  id: string;
  title: string;
  severity: Severity;
}[];
const cases: Record<string, [string, string[], BugCheck]> = {
  F1: [
    '/book/passengers',
    [
      'Lead passenger=Alex Doe',
      'Continue',
      'Continue',
      'Card number=4242424242424242',
      'Expiry=12/30',
      'Security code=123',
      '!Pay ',
    ],
    { type: 'requestCount', path: '/api/bookings', method: 'POST', min: 2 },
  ],
  F2: ['/', ['Return=2027-01-01', 'Find sailings'], { type: 'textVisible', text: 'Return Fri, 1 Jan 2027' }],
  F3: ['/book/passengers', [], { type: 'elementCovered', target: { role: 'button', name: 'Continue' } }],
  F4: ['/manage', ['Booking reference=NOPE', 'Surname=Doe', 'Find booking'], { type: 'blankPage' }],
  F5: [
    '/book/passengers',
    ['Add adult', 'Lead passenger=Alex Doe', 'Continue', 'Back'],
    { type: 'elementText', target: { css: 'output[aria-label="Adults count"]' }, equals: '1' },
  ],
  F6: [
    '/book/passengers',
    ['Add infant', 'Add infant'],
    { type: 'elementText', target: { css: 'output[aria-label="Infants count"]' }, equals: '2' },
  ],
};

test('Six Skerry defects replay 3/3 and 0/3 on fixed', async (t) => {
  const fixed = await startSkerry({ port: 0, fixed: 'all' });
  t.after(() => fixed.close());
  const { input, rpc, done } = await setup(t, async (call, opts) => {
    const phone = opts.title.endsWith('Otis');
    for (const { id, title, severity } of truth) {
      if (phone !== (id === 'F3')) continue;
      const [url, actions, check] = cases[id]!;
      let page = await call('open', { url });
      const from_step = Number(page.match(/Step (\d+)/)?.[1]);
      for (const step of actions) {
        if (step === 'Back') {
          page = await call('go_back');
          continue;
        }
        const [name, value] = step.replace(/^!/, '').split('=');
        const getRef = () =>
          page
            .split('\n')
            .find((l) => l.includes('ref=') && l.includes('"' + name))
            ?.match(/ref=(\w+)/)?.[1];
        if (!getRef()) page = await call('read_page');
        const ref = getRef();
        assert.ok(ref, name + ' missing: ' + page);
        page = await call(value ? 'type' : step.startsWith('!') ? 'double_click' : 'click', { ref, value });
        assert.ok(!page.includes(' ERROR '), page);
      }
      const result = await call('report_bug', {
        title,
        severity,
        expected: 'Valid',
        actual: title,
        steps: ['Open ' + url, ...actions],
        from_step,
        checks: [check],
      });
      assert.match(result, /report_bug OK/, result);
    }
    // The first finish is answered with what nobody tried yet.
    if (!phone) await call('finish');
    await call('finish', { journeys: [{ name: 'Booking', from_step: 0, to_step: 8 }] });
  });
  const { id } = await rpc('session.launch', {
    ...input,
    testers: 2,
    strategies: ['functional', 'responsive'],
    viewports: ['desktop', 'phone'],
  });
  const d = await done(id);
  assert.equal(d.endReason, 'completed', JSON.stringify(d.testers));
  assert.equal(d.findings.length, 6);
  assert.ok(d.events.every((e) => e.screenshot));
  assert.ok(d.map.journeys.length && d.map.edges.length && d.map.coverage.pagesTested >= 6);
  assert.ok(d.map.nodes.some((n) => n.path === '/fares' && n.status === 'unexplored'));
  assert.ok(d.network.some((n) => n.status === 201));
  assert.ok(d.console.some((e) => e.level === 'error'));
  await Promise.all(
    d.findings.map(async (f) => {
      assert.equal(f.verification, 'Verified', JSON.stringify(f));
      assert.equal(f.replays.reproduced, 3);
      const after = await rpc('finding.verify', { id: f.id, url: fixed.url });
      assert.deepEqual(after.replays, { planned: 3, completed: 3, reproduced: 0 }, JSON.stringify(after));
    }),
  );
  assert.ok((await rpc('session.get', { id })).findings.every((f) => f.verification === 'Verified'));
});
