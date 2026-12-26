import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import type { ServerMessage } from '@probe/contract';
import { WebSocket } from 'ws';
import { setup } from './helpers.ts';

test('clients hear of an action before the page changes, without secrets, and nothing is stored', async (t) => {
  const site = createServer((_, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<h1>Shop</h1><label>Password<input type=password></label>
      <button onclick="this.textContent = 'Ordered'">Order</button><p style="height:3000px"></p><button>Far away</button>`);
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  const url = 'http://127.0.0.1:' + (site.address() as { port: number }).port;

  const engine = await setup(t, async (call) => {
    const page = await call('open', { url: '/', saw: 'I start at the shop.' });
    const refOf = (line: RegExp) => line.exec(page)![1];
    await call('type', {
      ref: refOf(/textbox "Password".*?ref=(\w+)/),
      value: 'opensesame',
      saw: 'I sign in with opensesame.',
    });
    await call('click', { ref: refOf(/button "Order".*?ref=(\w+)/), saw: 'I order with opensesame.' });
    await call('click', { ref: refOf(/button "Far away".*?ref=(\w+)/) });
    await call('press_key', { key: 'Tab' });
    await call('read_page');
    await call('finish');
  });
  const messages: ServerMessage[] = [];
  const socket = new WebSocket(engine.url.replace('http', 'ws') + '/ws?token=' + engine.token);
  socket.on('message', (data: Buffer, isBinary) => {
    if (!isBinary) messages.push(JSON.parse(data.toString()));
  });
  await once(socket, 'open');
  t.after(() => socket.terminate());
  const { id } = await engine.rpc('session.launch', { ...engine.input, target: { mode: 'url', url } });
  const session = await engine.done(id);

  const actions = messages.flatMap((message) => (message.type === 'action' ? [message.action] : []));
  assert.deepEqual(
    actions.map(({ verb, target, remark }) => [verb, target, remark]),
    [
      ['open', '/', 'I start at the shop.'],
      ['type', 'Password', 'I sign in with [masked].'],
      ['click', 'Order', 'I order with [masked].'],
      ['click', 'Far away', ''],
      ['press', 'Tab', ''],
    ],
  );
  assert.ok(actions[2]!.box, 'the target is known before the click');
  assert.equal(actions[3]!.box, null, 'a target that is not in view yet has no place on the picture');
  for (const { k: stepNumber } of actions) {
    const isStart = (message: ServerMessage) => message.type === 'action' && message.action.k === stepNumber;
    const isStep = (message: ServerMessage) => message.type === 'event' && message.event.k === stepNumber;
    const startedAt = messages.findIndex(isStart);
    assert.ok(startedAt >= 0 && startedAt < messages.findIndex(isStep), `step ${stepNumber}`);
  }
  assert.doesNotMatch(JSON.stringify(messages), /opensesame/, 'no message had it, not even for a moment');
  assert.doesNotMatch(JSON.stringify(session), /opensesame/);
});
