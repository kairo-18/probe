import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createSocket } from 'node:dgram';
import { type AddressInfo, connect as connectTo, createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidLaunchInput } from '@probe/contract';
import { describeSides } from '../../../eval/android/ownership/side.ts';
import type { OpenAndroidDevice } from '../src/android/device.ts';
import { confineGuest, openWitnesses, proveWall } from '../src/android/driver/network-wall.ts';
import { systemClock } from '../src/android/journey/settle.ts';
import { parsePorts } from '../src/cli/run-session.ts';
import { localPorts } from '../src/android/local-ports.ts';
import { startEngine } from '../src/engine/start-engine.ts';

async function listen(context: TestContext, host = '127.0.0.1') {
  const server = createServer((socket) => socket.on('error', () => {}).end());
  server.listen(0, host);
  await once(server, 'listening');
  context.after(() => server.close());
  return { server, port: (server.address() as AddressInfo).port };
}

test(
  'under the wall only the named ports of this Mac can be reached',
  { skip: process.platform !== 'darwin' },
  async (context) => {
    const [named, other, other6] = [await listen(context), await listen(context), await listen(context, '::1')];
    const { probe } = describeSides('/private/tmp/probe-wall-test', 0, 5640);
    const wall = confineGuest(probe, { ports: [named.port] });
    const connect = (profile: string, host: string, port: number) =>
      spawnSync('/usr/bin/sandbox-exec', ['-p', profile, '/usr/bin/nc', '-zv', '-G', '2', host, String(port)], {
        encoding: 'utf8',
        timeout: 10_000,
      });
    assert.equal(connect(wall, '127.0.0.1', named.port).status, 0);
    for (const [host, port] of [
      ['127.0.0.1', other.port],
      ['::1', other6.port],
      // For documentation, so it belongs to nobody.
      ['192.0.2.1', 443],
    ] as const)
      assert.match(connect(wall, host, port).stderr, /not permitted/, host);
    // The address of this Mac in its network is no way around the wall.
    const lan = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === 'IPv4' && !address.internal)?.address;
    if (lan) assert.match(connect(wall, lan, (await listen(context, lan)).port).stderr, /not permitted/);
    // Without the wall they answer, so the refusals above mean something.
    assert.equal(connect('(version 1)(allow default)', '127.0.0.1', other.port).status, 0);
    assert.match(wall, /deny process-exec .*platform-tools\/adb/);
    // An allow rule with a filter wins over the deny, so there may be no other.
    assert.equal(wall.match(/allow network/g)?.length, 1);
  },
);

test(
  'no datagram gets through the wall, not even to a named port',
  { skip: process.platform !== 'darwin' },
  async (context) => {
    const socket = createSocket('udp4');
    let arrivals = 0;
    socket.on('message', () => (arrivals += 1));
    socket.bind(0, '127.0.0.1');
    await once(socket, 'listening');
    context.after(() => socket.close());
    const { port } = socket.address();
    const { probe } = describeSides('/private/tmp/probe-wall-test', 0, 5640);
    const send = async (profile: string) => {
      const options = { input: 'probe', timeout: 10_000 };
      spawnSync(
        '/usr/bin/sandbox-exec',
        ['-p', profile, '/usr/bin/nc', '-u', '-w', '1', '127.0.0.1', String(port)],
        options,
      );
      await sleep(50);
      return arrivals;
    };
    assert.equal(await send(confineGuest(probe, { ports: [port] })), 0);
    assert.equal(await send('(version 1)(allow default)'), 1, 'without the wall it arrives');
  },
);

/** Stands in for the device: what it can reach is up to the test. */
function deviceThat(reaches: (host: string, port: number, isUdp: boolean) => boolean, word = 'probe') {
  const tried: string[] = [];
  const tryFrom = async (command: string) => {
    const [, udp, host = '', port = ''] = /^nc (-u )?-w \d (\S+) (\d+)$/.exec(command)!;
    tried.push(command);
    if (!reaches(host, Number(port), !!udp)) return;
    const address = host === '10.0.2.2' ? '127.0.0.1' : '::1';
    if (udp) {
      const socket = createSocket('udp4');
      await new Promise<void>((resolve) => socket.send(word, Number(port), address, () => resolve()));
      socket.close();
    } else {
      const socket = connectTo({ host: address, port: Number(port) }, () => socket.write(word));
      await once(socket, 'close');
    }
  };
  return { tried, tryFrom };
}

test('the wall counts as proven only when the witnesses heard what they should, and nothing else', async (context) => {
  const witnesses = await openWitnesses([3000]);
  const { allowed, tcp, tcp6, udp } = witnesses;
  context.after(() => {
    witnesses.closeOthers();
    allowed.ipv4.close();
    allowed.ipv6.close();
  });
  assert.equal(new Set([3000, allowed.port, tcp.port]).size, 3);
  for (const forbidden of [tcp6, udp]) assert.notEqual(forbidden.port, allowed.port);
  const isAllowed = (port: number) => port === allowed.port;
  const mute = deviceThat((_, port) => isAllowed(port), 'other');
  await assert.rejects(proveWall(mute.tryFrom, witnesses, 2), /could not be checked/, 'another program came');
  const withoutIpv6 = deviceThat((host, port) => isAllowed(port) && host === '10.0.2.2');
  await assert.rejects(proveWall(withoutIpv6.tryFrom, witnesses, 2), /could not be checked/);
  const walled = deviceThat((_, port) => isAllowed(port));
  await proveWall(walled.tryFrom, witnesses, 2);
  assert.equal(walled.tried.length, 5);
  const leaking = deviceThat((_, port, isUdp) => isAllowed(port) || (isUdp && port === udp.port));
  await assert.rejects(proveWall(leaking.tryFrom, witnesses, 2), /must not reach/);
});

test('the command line takes ports with commas or one by one, and nothing that is not a port', () => {
  assert.deepEqual(parsePorts(['3000,8081', '4000']), [3000, 8081, 4000]);
  assert.equal(parsePorts(undefined), undefined);
  for (const value of ['3000,foo', '', '0x0bb8', '3000;1']) assert.throws(() => parsePorts([value]), /--local-port/);
});

test('ports of Android tools and of the system cannot be given to an app', () => {
  assert.deepEqual(localPorts.parse([3000, 8081]), [3000, 8081]);
  for (const ports of [
    [5037],
    [5554],
    [5585],
    [5640],
    [16_101],
    [80],
    [70_000],
    [3000, 3000],
    [1.5],
    [3001, 3002, 3003, 3004, 3005, 3006],
  ])
    assert.throws(() => localPorts.parse(ports), String(ports));
});

test('a run and its comparisons get the same ports, and need the server to be there', async (context) => {
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
  const opened: (number[] | undefined)[] = [];
  const openAndroidDevice: OpenAndroidDevice = async (_apk, _signal, network) => {
    opened.push(network?.localPorts);
    let count = 0;
    const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
    const read = async () => ({ nodes: [{ ...node, id: 'a:id/add', text: String(count) }] });
    return {
      build: { packageName: 'a', signer: 'a', digest: 'd', isCodeServed: true },
      read,
      reset: () => ((count = 0), read()),
      act: async () => void (count += 2),
      close: async () => {},
    };
  };
  const dataDir = mkdtempSync(join(tmpdir(), 'android-network-'));
  const engine = await startEngine({ dataDir, openAndroidDevice, harnesses: [], verifyReplays: 1 });
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const { rpc } = engine;
  const { server, port } = await listen(context);
  const launch: AndroidLaunchInput = {
    apk: '/a.apk',
    instructions: '',
    maxMinutes: 5,
    localPorts: [port],
    journey: { actions: [{ kind: 'tap', target: 'id/add' }], check: { target: 'id/add', expected: '1' } },
  };
  const ownPort = Number(new URL(engine.url).port);
  await assert.rejects(rpc('android.launch', { ...launch, localPorts: [ownPort] }), /belongs to Probe/);
  const { id } = await rpc('android.launch', launch);
  while (!(await rpc('session.get', { id })).endedAt) await sleep(5);
  const session = await rpc('session.get', { id });
  assert.deepEqual(session.androidLocalPorts, [port]);
  const findingId = session.findings[0]!.id;
  await rpc('android.verify', { id: findingId, apk: '/b.apk' });
  await rpc('regression.save', { id: findingId, expectedText: '1' });
  const { regression } = await rpc('android.regression', { id: findingId, apk: '/b.apk' });
  assert.deepEqual(opened, [[port], [port], [port]]);
  // The digest of the APK is not the whole build when a server has the code.
  assert.equal(regression?.lastRun?.isCodeServed, true);
  assert.match(session.findings[0]!.evidence.join(), /does not say which code ran/);
  server.close();
  await assert.rejects(rpc('android.verify', { id: findingId, apk: '/b.apk' }), /Nothing answers on 127.0.0.1/);
  await assert.rejects(rpc('android.launch', launch), /Nothing answers/);
  assert.equal(opened.length, 3);
});
