import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import type { ServerMessage, StartedAction } from '@probe/contract';
import { WebSocket } from 'ws';
import type { createScriptedHarness } from '../src/testing/scripted-harness.ts';
import { setup } from './helpers.ts';

type Script = Parameters<typeof createScriptedHarness>[0];
const PASSWORD = /textbox "Password".*?ref=(\w+)/;

/** Runs a session and returns everything a client got, and what is stored. */
async function runSession(t: TestContext, script: Script, testers = 1) {
  const site = createServer((_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<h1>Shop</h1><label onclick="" style="cursor: pointer">Password<input type="password"></label>
      <label>Card<input></label><a href="https://example.com/elsewhere">External</a><button>Go</button>`);
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  const engine = await setup(t, script);
  const messages: ServerMessage[] = [];
  const socket = new WebSocket(engine.url.replace('http', 'ws') + '/ws?token=' + engine.token);
  socket.on('message', (data: Buffer, isBinary) => {
    if (!isBinary) messages.push(JSON.parse(data.toString()));
  });
  await once(socket, 'open');
  t.after(() => socket.terminate());
  const url = 'http://127.0.0.1:' + (site.address() as { port: number }).port;
  const { id } = await engine.rpc('session.launch', { ...engine.input, testers, target: { mode: 'url', url } });
  const session = await engine.done(id);
  const actions = messages.flatMap((message) => (message.type === 'action' ? [message.action] : []));
  return { messages, session, actions };
}

const summarize = ({ verb, target, remark }: StartedAction) => [verb, target, remark];

test('a password typed through the label of its field is a secret too', async (t) => {
  const { messages, session, actions } = await runSession(t, async (call) => {
    const page = await call('open', { url: '/' });
    const ref = /generic \[ref=(\w+)\] \(clickable\)/.exec(page)![1];
    assert.match(await call('type', { ref, value: 'opensesame', saw: 'I sign in with opensesame.' }), /type OK/);
    await call('finish');
  });
  assert.deepEqual(actions.map(summarize).at(-1), ['type', 'Password', 'I sign in with [masked].']);
  assert.doesNotMatch(JSON.stringify([messages, session]), /opensesame/);
});

test('what was typed with a stale ref is hidden, because nobody knows for which field it was', async (t) => {
  const card = '4532015112830366';
  const { messages, session } = await runSession(t, async (call) => {
    const page = await call('open', { url: '/' });
    const refused = await call('type', { ref: 'e999', value: 'opensesame', saw: 'I sign in with opensesame.' });
    assert.match(refused, /Stale ref/);
    await call('type', { ref: 'e998', value: 'no remark this time' });
    await call('type', { ref: 'e997', value: card });
    await call('note', { text: `Paid with card${card}.` });
    await call('type', { ref: PASSWORD.exec(page)![1], value: 'opensesame' });
    await call('finish');
  });
  assert.doesNotMatch(JSON.stringify([messages, session]), /opensesame|no remark this time/);
  assert.doesNotMatch(JSON.stringify([messages, session]), new RegExp(card));
  const refused = session.events.filter((event) => event.tool.name === 'type' && !event.ok);
  assert.deepEqual(refused[0]!.tool.input, { ref: 'e999', value: '[masked]' });
  assert.equal(refused.length, 3);
});

test('a password that one tester typed is hidden in the live line of the others', async (t) => {
  const hasSpoken = Promise.withResolvers<void>();
  const hasTyped = Promise.withResolvers<void>();
  let testerCount = 0;
  const { messages, session, actions } = await runSession(
    t,
    async (call) => {
      if (testerCount++) {
        await call('open', { url: '/', saw: 'I will use opensesame.' });
        hasSpoken.resolve();
        await hasTyped.promise;
        await call('wait_for', { text: 'opensesame' });
      } else {
        const page = await call('open', { url: '/' });
        await hasSpoken.promise;
        await call('type', { ref: PASSWORD.exec(page)![1], value: 'opensesame' });
        hasTyped.resolve();
      }
      await call('finish');
    },
    2,
  );
  const { testerId } = actions.find(({ remark }) => remark)!;
  assert.deepEqual(actions.filter((action) => action.testerId === testerId).map(summarize), [
    ['open', '/', 'I will use opensesame.'],
    ['open', '/', 'I will use [masked].'],
    ['wait for', '[masked]', ''],
  ]);
  const typedAt = messages.findIndex((message) => message.type === 'action' && message.action.verb === 'type');
  assert.doesNotMatch(JSON.stringify(messages.slice(typedAt)), /opensesame/, 'nothing has it once it is known');
  assert.doesNotMatch(JSON.stringify(session), /opensesame/);
});

test('an action that is refused is not announced', async (t) => {
  const { session, actions } = await runSession(t, async (call) => {
    const page = await call('open', { url: '/' });
    await call('click', { ref: /link "External".*?ref=(\w+)/.exec(page)![1] });
    await call('click', { ref: /button "Go".*?ref=(\w+)/.exec(page)![1] });
    await call('finish');
  });
  assert.deepEqual(actions.map(summarize), [
    ['open', '/', ''],
    ['click', 'Go', ''],
  ]);
  assert.match(session.events.find((event) => event.target === 'External')!.detail, /Blocked outside target origin/);
});
