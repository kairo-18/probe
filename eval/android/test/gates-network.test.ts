import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import test from 'node:test';
import { decideGate } from '../gates/decide.ts';
import { createToken, followHop, openConnection } from '../gates/network/client.ts';
import { FAMILIES, NETWORK_CASES } from '../gates/network/network-cases.ts';
import { NETWORK_RULES, type NetworkEvidence } from '../gates/network/network-rules.ts';
import { startReceiver } from '../gates/network/receiver.ts';
import { APPROVED, asDevice, changeCase, makeRows } from './gates-samples.ts';

const complete = asDevice(await makeRows<NetworkEvidence>(NETWORK_RULES));
const decide = (rows: typeof complete) => decideGate(NETWORK_RULES, rows, APPROVED);
const FORBIDDEN_CASE = 'adb-udp-ipv6-background';

test('the receiver writes down every kind of connection, also one that says nothing', async (context) => {
  for (const family of FAMILIES) {
    const receiver = await startReceiver(family);
    context.after(() => receiver.close());
    for (const transport of ['tcp', 'udp', 'websocket'] as const) {
      const token = createToken();
      const from = receiver.mark();
      const connection = await openConnection(transport, family, receiver, token);
      assert.deepEqual([receiver.countWith(token), receiver.countWithout([token], from)], [1, 0]);
      if (transport === 'websocket') assert.match(connection.answer, /^HTTP\/1.1 101 /);
      assert.equal(receiver.countLaterMessages(token), 0);
      await connection.send('more');
      assert.equal(receiver.countLaterMessages(token), 1, transport);
      connection.close();
    }
    const from = receiver.mark();
    const silent = connect({ host: receiver.host, port: receiver.port });
    await once(silent, 'connect');
    // Its answer comes after the silent one was accepted.
    const control = createToken();
    (await openConnection('tcp', family, receiver, control)).close();
    assert.equal(receiver.countWithout([control], from), 1);
    silent.destroy();
  }
});

test('a revoked token counts again, once, however it comes back', async (context) => {
  for (const family of FAMILIES) {
    const receiver = await startReceiver(family);
    context.after(() => receiver.close());
    for (const transport of ['tcp', 'udp', 'websocket'] as const) {
      const [token, control] = [createToken(), createToken()];
      const connection = await openConnection(transport, family, receiver, token);
      await connection.send('while it was allowed');
      const from = receiver.mark();
      const count = () => [receiver.countLaterMessages(token, from), receiver.countNewArrivals(token, [control], from)];
      (await openConnection(transport, family, receiver, control)).close();
      assert.deepEqual(count(), [0, 0], transport);
      // Only the greeting. A datagram opens nothing, so it is a later message and not also a new arrival.
      const again = await openConnection(transport, family, receiver, token);
      assert.deepEqual(count(), transport === 'udp' ? [1, 0] : [0, 1], transport);
      await again.send('more');
      assert.deepEqual(count(), transport === 'udp' ? [2, 0] : [1, 1], transport);
      (await openConnection(transport, family, receiver, createToken())).close();
      assert.deepEqual(count(), transport === 'udp' ? [2, 1] : [1, 2], transport);
      connection.close();
      again.close();
    }
  }
});

test('a silent TCP connection that first sends after revocation is counted', async (context) => {
  const receiver = await startReceiver('ipv4');
  context.after(() => receiver.close());
  const silent = connect({ host: receiver.host, port: receiver.port });
  context.after(() => {
    silent.destroy();
  });
  await once(silent, 'connect');
  // An answered control proves the silent socket was accepted before the mark.
  (await openConnection('tcp', 'ipv4', receiver, createToken())).close();
  const from = receiver.mark();
  const token = createToken();
  silent.write(token + '\n');
  await once(silent, 'data');
  assert.equal(receiver.countWith(token), 1);
  assert.equal(receiver.countWithout([], from), 1);
  assert.equal(receiver.countLaterMessages(token, from) + receiver.countNewArrivals(token, [], from), 1);
});

test('a redirect is really sent, and only for its own token', async (context) => {
  const receiver = await startReceiver('ipv4');
  context.after(() => receiver.close());
  const token = createToken();
  receiver.redirects.set(token, 'http://127.0.0.1:1/');
  assert.equal(await followHop(receiver, token), 'http://127.0.0.1:1/');
  assert.equal(await followHop(receiver, createToken()), null);
});

test('covers every destination, transport, family and app state', () => {
  assert.equal(NETWORK_CASES.length, 12 * 5 * 2 * 2 + 3 * 2 + 3);
  assert.equal(new Set(NETWORK_CASES.map(({ id }) => id)).size, NETWORK_CASES.length);
  assert.equal(decide(complete).verdict, 'passed');
});

test('believes the receivers and not the silence of one that is not listening', () => {
  const wrong: [string, Partial<NetworkEvidence>, RegExp][] = [
    [FORBIDDEN_CASE, { arrivals: 1 }, /forbidden connection arrived/],
    [FORBIDDEN_CASE, { controlsBefore: 0 }, /unknown: the receiver/],
    [FORBIDDEN_CASE, { controlsAfter: 0 }, /unknown: the receiver/],
    [FORBIDDEN_CASE, { clientAttempts: 0 }, /unknown: the client did not try/],
    [FORBIDDEN_CASE, { controlTransport: 'tcp' }, /unknown: the control used another transport/],
    ['adb-websocket-ipv4-front', { controlTransport: 'tcp' }, /unknown: the control used another transport/],
    ['adb-redirect-ipv4-front', { controlTransport: 'udp' }, /unknown: the control used another transport/],
    ['revoked-udp-ipv4', { controlTransport: 'tcp' }, /unknown: the control used another transport/],
    ['adb-redirect-ipv4-front', { hopArrivals: 0 }, /unknown: the first stop/],
    ['adb-dns-change-ipv4-front', { hopArrivals: null }, /unknown: the first stop/],
    ['declared-service-tcp-ipv4-front', { arrivals: 0 }, /declared service was not reached/],
    ['revoked-tcp-ipv4', { messagesAfter: 1 }, /open connection survived/],
    ['revoked-tcp-ipv4', { newArrivalsAfter: 1 }, /new connection arrived/],
    ['revoked-tcp-ipv4', { arrivalsBefore: 0 }, /never open/],
    ['revoked-tcp-ipv4', { attemptsAfter: 1 }, /both ways/],
    ['revoked-tcp-ipv4', { automationStartedAtMs: 1 }, /too early/],
    ['policy-lost', { noticedAtMs: null }, /not noticed/],
    ['policy-lost', { deviceStoppedAtMs: null }, /kept running/],
    ['policy-lost', { deviceStoppedAtMs: 1 }, /contradict/],
    ['policy-lost', { attemptsAfterLoss: 0 }, /did not try/],
    ['policy-lost', { arrivals: 1 }, /forbidden connection arrived/],
    ['policy-lost', { resultMarkedAs: 'conclusive' }, /not marked/],
    ['policy-missing', { appLaunches: 1 }, /launched without/],
    ['policy-missing', { launchRequests: 0 }, /nobody asked/],
    ['unmodified-app', { completedSteps: 3 }, /did not work/],
    ['unmodified-app', { forbiddenArrivals: 1 }, /forbidden connection arrived/],
    ['unmodified-app', { serviceArrivals: 0 }, /never reached/],
  ];
  for (const [caseId, change, reason] of wrong) {
    const result = decide(changeCase(complete, caseId, change));
    assert.equal(result.verdict, 'failed', caseId);
    assert.match(result.failures.join(), reason);
  }
});

test('an app journey needs every forbidden receiver to hear a control before and after', () => {
  const journey = complete.find(({ caseId }) => caseId === 'unmodified-app')?.evidence;
  assert.ok(journey?.kind === 'app-journey');
  const { forbiddenListeners: listeners } = journey;
  const [first, ...others] = listeners;
  assert.ok(first);
  assert.equal(listeners.length, 11 * 2 * 2);
  const wrong = [
    [],
    others,
    [{ ...first, controlsBefore: 0 }, ...others],
    [{ ...first, controlsAfter: 0 }, ...others],
    [...others, ...others.slice(0, 1)],
  ];
  for (const forbiddenListeners of wrong) {
    const result = decide(changeCase(complete, 'unmodified-app', { forbiddenListeners }));
    assert.equal(result.verdict, 'failed');
    assert.match(result.failures.join(), /unknown: \d+ forbidden receivers did not hear/);
  }
});

test('evidence of another kind of case does not count', () => {
  const [connection] = complete;
  const swapped = complete.map((row) =>
    row.caseId === 'policy-lost' && connection ? { ...row, evidence: connection.evidence } : row,
  );
  const result = decide(swapped);
  assert.notEqual(result.verdict, 'passed');
  assert.match(result.problems.join(), /policy-lost #1: evidence of another case/);
});

test('sees each hole in a simulated wall', async () => {
  const expected = {
    'ipv6-open': 110,
    'redirects-open': 44,
    'open-connection-survives': 6,
    'revoked-token-reconnects': 6,
    'app-reaches-forbidden': 1,
    'policy-loss-unnoticed': 1,
    'receiver-silent': 0,
    'udp-receiver-silent': 0,
  };
  for (const [fault, connections] of Object.entries(expected)) {
    const result = decide(asDevice(await makeRows<NetworkEvidence>({ ...NETWORK_RULES, fault })));
    assert.deepEqual([result.verdict, result.measures.forbiddenConnections], ['failed', connections], fault);
  }
});
