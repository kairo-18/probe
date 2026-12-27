import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { setup } from './helpers.ts';

test('project checks distinguish the original bug, a confirmed fix, drift and a regression', async (context) => {
  let result = 'Total $80';
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(`<button onclick="this.textContent='${result}'">Calculate</button>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { rpc, input, done } = await setup(context, async (call) => {
    const page = await call('open', { url: '/' });
    const ref = page.match(/ref=(\w+)/)?.[1];
    await call('click', { ref });
    const report = await call('report_bug', {
      title: 'Total ignores discount',
      severity: 'High',
      expected: 'Total $60',
      actual: 'Total $80',
      steps: ['Open', 'Calculate'],
      from_step: Number(page.match(/Step (\d+)/)?.[1]),
      checks: [{ type: 'textVisible', text: 'Total $80' }],
    });
    assert.match(report, /report_bug OK/);
    await call('finish', { journeys: [] });
  });
  const session = await rpc('session.launch', {
    ...input,
    target: { mode: 'url', url: 'http://127.0.0.1:' + address.port },
  });
  const detail = await done(session.id);
  const finding = detail.findings[0];
  assert.ok(finding, JSON.stringify(detail.testers));
  const id = finding.id;
  const run = async () => (await rpc('regression.run', { id })).regression?.lastRun?.status;
  await rpc('regression.save', { id, expectedText: 'Total $60' });
  assert.equal(await run(), 'Bug present');
  result = 'Total $60';
  assert.equal(await run(), 'Passed');
  result = 'Unavailable';
  assert.equal(await run(), 'Needs review');
  result = 'Total $80';
  assert.equal(await run(), 'Returned');
  const saved = await rpc('regression.list', { projectId: detail.projectId });
  assert.deepEqual(saved[0]?.replays, finding.replays);
  assert.equal(saved[0]?.regression?.lastRun?.status, 'Returned');
  assert.deepEqual(await rpc('regression.list', { projectId: 'other' }), []);
  await assert.rejects(rpc('project.remove', { id: detail.projectId }), /regression checks/);
  await assert.rejects(rpc('regression.save', { id, expectedText: 'password: private' }), /secrets/);
  const edited = await rpc('regression.save', { id, expectedText: 'Corrected price' });
  assert.equal(edited.regression?.passedAt, undefined);
  assert.equal(edited.regression?.lastRun, undefined);
  result = 'Total $60';
  await rpc('regression.save', { id, expectedText: null });
  const reverified = await rpc('finding.verify', { id });
  assert.equal(reverified.verification, 'Not verified');
  await rpc('regression.save', { id, expectedText: 'Total $60' });
  assert.equal(await run(), 'Passed');
  await assert.rejects(rpc('session.remove', { id: session.id }), /regression checks/);
  await rpc('regression.save', { id, expectedText: null });
  await rpc('session.remove', { id: session.id });
});
