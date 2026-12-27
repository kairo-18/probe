import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionDetail } from '@probe/contract';
import { timeFirstBug } from '../../../eval/first-bug-timing.ts';
import { msToFirstVerifiedBug } from '../src/findings/first-verified-bug.ts';
import { setup } from './helpers.ts';

test('the time to the first verified bug counts start and replays', async (t) => {
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/book/passengers' });
    for (const _ of ['first', 'second']) {
      // The page draws its buttons again after each click.
      const page = await call('read_page');
      await call('click', { ref: page.match(/button "Add infant".*?ref=(\w+)/)?.[1] });
    }
    await call('report_bug', {
      title: 'More infants than adults',
      severity: 'Medium',
      expected: 'One infant for each adult',
      actual: 'Two infants',
      steps: ['Add two infants'],
      from_step: 0,
      checks: [{ type: 'elementText', target: { css: 'output[aria-label="Infants count"]' }, equals: '2' }],
    });
    await call('finish');
    await call('finish');
  });
  const requestedAt = Date.now();
  const session = await done((await rpc('session.launch', input)).id);
  const [finding] = session.findings;
  assert.equal(finding?.verification, 'Verified', JSON.stringify(session.testers));
  assert.ok(session.createdAt >= requestedAt && finding.verifiedAt! > finding.createdAt);
  assert.equal(msToFirstVerifiedBug(session), finding.verifiedAt! - session.createdAt);
  assert.equal(msToFirstVerifiedBug({ ...session, findings: [] }), null);

  const timing = timeFirstBug(session, session.findings)!;
  const sum = Object.values(timing.breakdown).reduce((total, seconds) => total + seconds, 0);
  assert.ok(Math.abs(sum - timing.seconds) < 0.4, JSON.stringify(timing));
});

test('time is divided into model turns, browser and network without counting any of it twice', () => {
  const step = (k: number, t: number, durationMs: number) => ({ testerId: 'a', k, t, tool: { durationMs } });
  const request = (t: number, durationMs: number) => ({ testerId: 'a', t, durationMs });
  const finding = {
    testerId: 'a',
    testerName: 'Wren',
    label: 'F1',
    k: 1,
    createdAt: 15_900,
    t: 9900,
    verifiedAt: 20_000,
  };
  const session = {
    createdAt: 1000,
    events: [step(0, 5000, 3000), step(1, 10_000, 1000), step(2, 12_000, 500)],
    // The first two overlap, and the last one ends after its step.
    network: [request(3000, 1000), request(4000, 1500), request(9800, 1500), request(11_000, 500)],
  } as unknown as SessionDetail;
  const timing = timeFirstBug(session, [finding] as never)!;
  assert.deepEqual(timing.breakdown, {
    startup: 5,
    modelTurns: 6,
    browserActions: 1.2,
    network: 2.8,
    verification: 4,
  });
  assert.equal(timing.seconds, 19);
});
