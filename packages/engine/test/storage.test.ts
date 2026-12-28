import { Store } from '../src/storage/store.ts';
import { SavedSignIns } from '../src/sign-in/saved-sign-ins.ts';
import { VerificationQueue } from '../src/findings/verification-queue.ts';
import { ProjectServers } from '../src/projects/project-servers.ts';
import { verifyFindingAgain } from '../src/engine/finding-actions.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setup } from './helpers.ts';
import { startEngine } from '../src/engine/start-engine.ts';

test('starts project from disk, shuts it down, recovers crash and expires old sessions', async (t) => {
  const { input, rpc, done, close, dataDir } = await setup(t, async (call) => {
    assert.match(await call('open', { url: '/' }), /Find sailings/);
    await call('finish');
  });
  const s = createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const address = s.address();
  if (!address || typeof address === 'string') throw Error('Missing address');
  s.close();
  await once(s, 'close');
  const url = 'http://127.0.0.1:' + address.port;
  const p = await rpc('project.create', {
    name: 'Local',
    url,
    path: resolve('../../fixtures/skerry'),
    startCommand: 'node server.mjs --port ' + address.port,
  });
  const { id } = await rpc('session.launch', { ...input, target: { mode: 'project', projectId: p.id } });
  const d = await done(id);
  assert.equal(d.endReason, 'completed');
  await close();
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(500) }));
  const db = new DatabaseSync(join(dataDir, 'probe.db'));
  db.prepare(
    "UPDATE sessions SET pid=2000000000,data=json_set(data,'$.endedAt',NULL,'$.testers[0].status','running')",
  ).run();
  const other = await startEngine({ dataDir });
  assert.equal((await other.rpc('session.get', { id })).testers[0]?.status, 'stopped');
  await other.close();
  db.prepare("UPDATE sessions SET data=json_set(data,'$.endedAt',1)").run();
  db.close();
  const again = await startEngine({ dataDir });
  t.after(again.close);
  assert.equal((await again.rpc('app.bootstrap', {})).sessions.length, 0);
});

test('CLI verifies persisted finding by label, accepts masked value, preserves accepted evidence', async (t) => {
  const app = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(
      "<label>Code<input type=password oninput=\"document.querySelector('p').textContent=this.value.length>4?'Wrong':''\"></label><p></p>",
    );
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const a = app.address();
  if (!a || typeof a === 'string') throw Error('Missing address');
  const { rpc, input, done, dataDir, close } = await setup(t, async (call) => {
    const result = await call('open', { url: '/' });
    const ref = result.match(/textbox .*?\[ref=(\w+)\]/)?.[1];
    await call('type', { ref, value: 'mysecret' });
    await call('report_bug', {
      title: 'Bad validation',
      expected: 'Pass',
      actual: 'Fail',
      steps: ['Type code'],
      from_step: 0,
      checks: [{ type: 'textVisible', text: 'Wrong' }],
      severity: 'High',
    });
    await call('finish');
  });
  await rpc('settings.update', { patch: { verifyReplays: 1 } });
  const { id } = await rpc('session.launch', { ...input, target: { mode: 'url', url: 'http://127.0.0.1:' + a.port } });
  const d = await done(id);
  assert.equal(d.findings[0]?.verification, 'Verified', JSON.stringify(d.testers));
  assert.doesNotMatch(JSON.stringify(d), /mysecret/);
  await assert.rejects(rpc('regression.save', { id: d.findings[0].id, expectedText: 'Valid' }), /masked values/);
  await rpc('finding.triage', { id: d.findings[0].id, triage: 'accepted' });
  await close();
  await checkFailedRetry(dataDir, d.findings[0].id);
  const db = new DatabaseSync(join(dataDir, 'probe.db'));
  db.prepare("UPDATE sessions SET data=json_set(data,'$.endedAt',1)").run();
  db.close();
  for (const [value, code] of [
    ['abc', 0],
    ['mysecret', 1],
  ] as const) {
    const cli = spawn(process.execPath, ['src/cli.ts', 'verify', 'F1', '--session', id, '--value', value, '--json'], {
      env: { ...process.env, PROBE_DATA_DIR: dataDir },
    });
    let out = '';
    cli.stdout.on('data', (s) => (out += s));
    const [exit] = await once(cli, 'close');
    assert.equal(exit, code);
    assert.equal(JSON.parse(out).replays.reproduced, code);
    assert.doesNotMatch(out, /mysecret/);
  }
  const interrupted = new DatabaseSync(join(dataDir, 'probe.db'));
  interrupted
    .prepare(
      "UPDATE findings SET pid=2000000000,data=json_set(data,'$.verification','Verifying','$.runsText','Verifying','$.replays.completed',0)",
    )
    .run();
  interrupted.close();
  const store = new Store(dataDir, () => {});
  try {
    const before = store.get('findings', d.findings[0].id);
    assert.equal(before.verification, 'Interrupted');
    assert.equal(before.runsText, '0 of 1 completed');
    store.removeSession(id);
    assert.throws(() => store.updateFinding(before.id, () => {}), /Unknown findings/);
    assert.throws(() => store.saveNewFinding(before), /Unknown sessions/);
    assert.deepEqual(store.list('findings', id), []);
  } finally {
    store.close();
  }
});

test('engine main announces authenticated URL and exits on SIGTERM', async (t) => {
  const { dataDir } = await setup(t, async () => {});
  const child = spawn(process.execPath, ['src/main.ts'], { env: { ...process.env, PROBE_DATA_DIR: dataDir } });
  t.after(() => {
    child.kill();
  });
  const { url, token } = JSON.parse((await once(child.stdout, 'data'))[0]);
  const result = await fetch(url + '/rpc', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token },
    body: '{"method":"app.bootstrap","params":{}}',
  });
  assert.equal(((await result.json()) as { ok: boolean }).ok, true);
  child.kill('SIGTERM');
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
});

async function checkFailedRetry(dataDir: string, findingId: string) {
  const store = new Store(dataDir, () => {});
  const other = new Store(dataDir, () => {});
  try {
    const shutdown = new AbortController().signal;
    const projectServers = new ProjectServers(shutdown, () => false);
    const fail = async () => {
      throw Error('Browser unavailable');
    };
    const services = { store, shutdown, projectServers, getBrowser: fail, openTarget: fail };
    const signIns = new SavedSignIns({ ...services, readKey: fail, openVisibleBrowser: fail });
    const queue = new VerificationQueue({ ...services, signIns, isSessionActive: () => false });
    const request = { findingId, maskedValues: ['secret'] };
    const pending = assert.rejects(verifyFindingAgain(store, queue, request), /Browser unavailable/);
    const current = other.get('findings', findingId);
    assert.equal(current.verification, 'Verifying');
    assert.equal(current.replays.reproduced, 0);
    assert.throws(() => verifyFindingAgain(other, queue, request), /already/);
    assert.throws(() => other.removeSession(current.sessionId), /verification/);
    other.updateFinding(findingId, (finding) => {
      finding.triage = 'dismissed';
      finding.sentHistory.push({ agent: 'Test', at: 1 });
    });
    await pending;
    const result = store.get('findings', findingId);
    assert.equal(result.triage, 'dismissed');
    assert.equal(result.sentHistory.at(-1)?.agent, 'Test');
    assert.equal(result.verification, 'Verification error');
    assert.equal(result.runsText, '0 of 1 replays');
    store.updateFinding(findingId, (finding) => {
      finding.triage = 'accepted';
    });
  } finally {
    store.close();
    other.close();
  }
}
