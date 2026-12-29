import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AndroidLaunchInput } from '@probe/contract';
import { describeSides } from '../../../eval/android/ownership/side.ts';
import type { OpenAndroidDevice } from '../src/android/device.ts';
import { confineGuest } from '../src/android/driver/network-wall.ts';
import { systemClock } from '../src/android/journey/settle.ts';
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
    const wall = confineGuest(probe, [named.port]);
    const connect = (profile: string, host: string, port: number, ...more: string[]) =>
      spawnSync(
        '/usr/bin/sandbox-exec',
        ['-p', profile, '/usr/bin/nc', '-zv', '-G', '2', ...more, host, String(port)],
        {
          encoding: 'utf8',
          timeout: 10_000,
        },
      );
    assert.equal(connect(wall, '127.0.0.1', named.port).status, 0);
    for (const [host, port] of [
      ['127.0.0.1', other.port],
      ['::1', other6.port],
      // For documentation, so it belongs to nobody.
      ['192.0.2.1', 443],
    ] as const)
      assert.match(connect(wall, host, port).stderr, /not permitted/, host);
    assert.notEqual(connect(wall, '127.0.0.1', other.port, '-u').status, 0, 'UDP');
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
    [1, 2, 3, 4, 5, 6],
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
  const openAndroidDevice: OpenAndroidDevice = async (_apk, _signal, ports) => {
    opened.push(ports);
    let count = 0;
    const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
    const read = async () => ({ nodes: [{ ...node, id: 'a:id/add', text: String(count) }] });
    return {
      build: { packageName: 'a', signer: 'a', digest: 'd' },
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
  assert.deepEqual(opened, [[port], [port]]);
  server.close();
  await assert.rejects(rpc('android.verify', { id: findingId, apk: '/b.apk' }), /Nothing answers on 127.0.0.1/);
  await assert.rejects(rpc('android.launch', launch), /Nothing answers/);
  assert.equal(opened.length, 2);
});
