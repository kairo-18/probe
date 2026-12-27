import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startEngine } from '../src/engine/start-engine.ts';
import { setup } from './helpers.ts';

test('project checks distinguish the original bug, a confirmed fix, drift and a regression', async (context) => {
  let result = 'Total $80';
  let initial = '';
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(
      `<button onclick="document.querySelector('p').textContent='${result}'">Calculate</button><p>${initial}</p>`,
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { rpc, input, done, close, dataDir } = await setup(context, async (call) => {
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
  const running = run();
  await assert.rejects(run(), /already running/);
  await assert.rejects(rpc('regression.save', { id, expectedText: null }), /already running/);
  assert.equal(await running, 'Bug present');
  initial = 'Total $80';
  result = 'Total $60';
  assert.equal(await run(), 'Passed');
  initial = '';
  const unchanged = await rpc('regression.save', { id, expectedText: 'Total $60' });
  assert.ok(unchanged.regression?.passedAt);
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
  assert.equal(reverified.verification, 'No longer reproduces');
  assert.ok(reverified.checkedAt);
  await rpc('regression.save', { id, expectedText: 'Total $60' });
  assert.equal(await run(), 'Passed');
  await assert.rejects(rpc('session.remove', { id: session.id }), /regression checks/);
  const before = (await rpc('regression.list', { projectId: detail.projectId }))[0]?.regression;
  const interrupted = assert.rejects(run(), /abort/i);
  await close();
  await interrupted;
  const database = new DatabaseSync(join(dataDir, 'probe.db'));
  database.prepare("UPDATE sessions SET data=json_set(data,'$.endedAt',1)").run();
  database.close();
  const reopened = await startEngine({ dataDir });
  context.after(reopened.close);
  const retained = await reopened.rpc('regression.list', { projectId: detail.projectId });
  assert.deepEqual(retained[0]?.regression, before);
  await context.test('successive checks reuse the project start command', async () => {
    server.close();
    await once(server, 'close');
    const offline = await reopened.rpc('regression.run', { id });
    assert.equal(offline.regression?.lastRun?.status, 'Needs review');
    assert.doesNotMatch(offline.regression.lastRun.note, /^Error: /);
    writeFileSync(
      join(dataDir, 'server.mjs'),
      `
      import {appendFileSync} from 'node:fs';
      import {createServer} from 'node:http';
      appendFileSync('starts','1');
      createServer((request,response)=>{
        response.setHeader('Content-Type','text/html');
        response.end(\`<button onclick="this.textContent='Total $60'">Calculate</button>\`);
      }).listen(${address.port},'127.0.0.1');
    `,
    );
    await reopened.rpc('project.update', {
      id: detail.projectId,
      patch: { path: dataDir, startCommand: 'node server.mjs' },
    });
    for (let index = 0; index < 2; index++) {
      const check = await reopened.rpc('regression.run', { id });
      assert.equal(check.regression?.lastRun?.status, 'Passed', check.regression?.lastRun?.note);
    }
    assert.equal(readFileSync(join(dataDir, 'starts'), 'utf8'), '1');
  });
  await reopened.rpc('regression.save', { id, expectedText: null });
  await reopened.rpc('session.remove', { id: session.id });
});
