import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { setup } from './helpers.ts';
import { startEngine } from '../src/engine/start-engine.ts';

test(
  'three testers, preview, pause gate, queued steer, concurrent CLI, resume and stop',
  { timeout: 15000 },
  async (t) => {
    let ready = 0;
    const started = Promise.withResolvers<void>();
    const probe = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const { rpc, url, token, input, dataDir } = await setup(t, async (call, opts, message) => {
      if (message.startsWith('Continue')) {
        await call('note', { text: 'resumed' });
        if (message.includes('try again')) resume.resolve();
      } else {
        await call('open', { url: '/' });
        if (++ready === 3) started.resolve();
        await probe.promise;
        await assert.rejects(call('reload'), /Paused/);
        blocked.resolve();
      }
      await new Promise<void>((resolve) => opts.signal.addEventListener('abort', () => resolve()));
    });
    const ws = new WebSocket(url.replace('http', 'ws') + '/ws?token=' + token, { origin: 'probe-app://app' });
    await once(ws, 'open');
    const { id, testers } = await rpc('session.launch', { ...input, testers: 3 });
    const testerId = testers[0]!.id;
    const preview = Promise.withResolvers<Buffer>();
    ws.on('message', (data, binary) => {
      if (binary) preview.resolve(data as Buffer);
    });
    ws.send(JSON.stringify({ type: 'preview', testerIds: [testerId] }));
    await started.promise;
    assert.equal((await preview.promise).subarray(0, 36).toString(), testerId);
    await rpc('session.pause', { id });
    probe.resolve();
    await blocked.promise;
    assert.equal((await rpc('session.steer', { id, testerId, text: 'try again' })).status, 'queued');
    const { stdout } = await promisify(execFile)(process.execPath, ['src/cli.ts', 'sessions', '--json'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, PROBE_DATA_DIR: dataDir },
    });
    assert.equal(JSON.parse(stdout)[0].endedAt, null);
    const d = await rpc('session.get', { id });
    assert.equal(d.events.length, 3);
    assert.ok(d.testers.every((t) => t.status === 'paused'));
    const { file, frames } = await rpc('session.frames', { id, testerId });
    assert.ok(frames.length);
    const headers = { authorization: 'Bearer ' + token, range: 'bytes=0-1', origin: 'http://localhost:5151' };
    const r = await fetch(url + '/artifacts/' + id + '/' + file, { headers });
    assert.equal(r.status, 206);
    assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [255, 216]);
    assert.equal((await fetch(url + '/rpc', { method: 'POST' })).status, 401);
    assert.equal(
      (await fetch(url + '/rpc', { method: 'POST', headers: { ...headers, origin: 'https://outside.invalid' } }))
        .status,
      403,
    );
    await rpc('session.resume', { id });
    await resume.promise;
    const start = Date.now();
    await rpc('session.stop', { id });
    assert.ok(Date.now() - start < 2000);
    const done = await rpc('session.get', { id });
    assert.equal(done.endReason, 'user-stopped');
    assert.equal(done.steers[0]?.status, 'applied');
    ws.close();
  },
);

for (const error of ['401 provider.auth', 'usage limit reached, resets at 14:00', 'budget', 'time-limit']) {
  test('ends on ' + error, async (t) => {
    let starts = 0;
    const { input, rpc, done } = await setup(
      t,
      async (call, opts) => {
        starts++;
        if (error === 'budget') opts.onUsage({ costUsd: 1, inputTokens: 100, outputTokens: 1, cacheReadTokens: 0 });
        else if (error === 'time-limit') {
          const original = Date.now;
          t.mock.method(Date, 'now', () => original() + 300001);
          await sleep(500);
        } else opts.onFailure(error);
      },
      'api',
    );
    const { id } = await rpc('session.launch', input);
    const d = await done(id);
    assert.equal(starts, 1);
    assert.equal(d.endReason, error.startsWith('401') ? 'error' : error.startsWith('usage') ? 'usage-limit' : error);
    assert.ok(d.testers[0]?.statusReason?.includes(error));
  });
}

test('trivial check, dedupe, refused fifth repeat, settings and removal', async (t) => {
  const { rpc, input, done, close, dataDir } = await setup(t, async (call) => {
    await call('open', { url: '/' });
    const args = {
      title: 'Still here',
      expected: 'x',
      actual: 'y',
      steps: ['Open'],
      severity: 'Low',
      checks: [{ type: 'textVisible', text: 'Skerry' }],
    };
    assert.match(await call('report_bug', { ...args, from_step: 1 }), /successful open/);
    assert.match(
      await call('report_bug', { ...args, from_step: 0, checks: [{ type: 'blankPage' }] }),
      /check is false/,
    );
    assert.match(await call('report_bug', { ...args, from_step: 0 }), /report_bug OK/);
    assert.match(await call('report_bug', { ...args, from_step: 0 }), /Similar to F1/);
    for (let i = 1; i <= 5; i++) {
      const text = await call('read_page');
      if (i === 3) assert.match(text, /Repeated action/);
      if (i === 5) assert.match(text, /refused/);
    }
    // The first finish is answered with what nobody tried yet.
    await call('finish');
    await call('finish');
  });
  await rpc('settings.update', { patch: { verifyReplays: 1, recordVideo: false, recordingsDir: dataDir + '/custom' } });
  const { id } = await rpc('session.launch', input);
  const d = await done(id);
  assert.equal(d.endReason, 'completed', d.testers[0]?.statusReason || '');
  assert.equal(d.findings[0]?.verification, 'Not verified');
  assert.match(d.findings[0]?.verificationNote || '', /already held/);
  assert.equal(d.testers[0]?.hasFrames, false);
  await rpc('finding.triage', { id: d.findings[0].id, triage: 'dismissed' });
  await close();
  const other = await startEngine({ dataDir });
  t.after(other.close);
  assert.equal((await other.rpc('session.get', { id })).bugCount, 0);
  assert.ok((await other.rpc('storage.stats', {})).bytes);
  await other.rpc('session.remove', { id });
  assert.equal((await other.rpc('storage.stats', {})).bytes, 0);
});
