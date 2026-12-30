import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo, connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect as connectTls } from 'node:tls';
import type { AndroidLaunchInput, AndroidSite } from '@probe/contract';
import { describeSides } from '../../../eval/android/ownership/side.ts';
import { androidInput } from '../src/android/inputs.ts';
import { type AppNetwork, networkOf } from '../src/android/app-network.ts';
import type { OpenAndroidDevice } from '../src/android/device.ts';
import { openGateway } from '../src/android/driver/gateway.ts';
import { confineGuest } from '../src/android/driver/network-wall.ts';
import { endedWithAnother } from '../src/android/driver/google-services.ts';
import { listMissingPermissions } from '../src/android/driver/permissions.ts';
import { isPublicAddress } from '../src/android/driver/public-address.ts';
import { SiteList } from '../src/android/driver/site-list.ts';
import { hideIdentifiers, isHostName, readTlsName } from '../src/android/driver/tls-name.ts';
import { systemClock } from '../src/android/journey/settle.ts';
import { androidPromptFor } from '../src/android/tools.ts';
import { startEngine } from '../src/engine/start-engine.ts';

// ---------- addresses ----------

test('only addresses of the internet are public', () => {
  for (const address of ['1.1.1.1', '142.250.80.46', '172.32.0.1', '100.63.0.1', '2606:4700::1111', '2a00:1450::1'])
    assert.ok(isPublicAddress(address, {}), address);
  for (const address of [
    '127.0.0.1',
    '0.0.0.0',
    '10.0.2.2',
    '192.168.1.1',
    '172.16.0.1',
    '172.31.255.255',
    '169.254.169.254',
    '100.64.0.1',
    '192.0.2.1',
    '198.18.0.1',
    '224.0.0.251',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    'fec0::2',
    'ff02::fb',
    '64:ff9b::a00:1',
    '2002:a00:1::',
    '2001:db8::1',
    '::ffff:192.168.1.1',
    '::ffff:1.1.1.1',
    '2001:0:a00:1::',
    'example.com',
    '',
  ])
    assert.ok(!isPublicAddress(address, {}), address);
});

test('a public address in the network of this Mac belongs to its neighbours', () => {
  const about = { netmask: '', mac: '', internal: false };
  const interfaces = {
    en0: [
      { ...about, address: '2a02:8071::5', family: 'IPv6' as const, cidr: '2a02:8071::5/64', scopeid: 0 },
      { ...about, address: '8.8.4.4', family: 'IPv4' as const, cidr: '8.8.4.4/24' },
    ],
  };
  for (const address of ['2a02:8071::99', '8.8.4.1']) assert.ok(!isPublicAddress(address, interfaces), address);
  for (const address of ['2a02:8071:0:1::1', '8.8.8.8']) assert.ok(isPublicAddress(address, interfaces), address);
});

// ---------- names ----------

/** The first bytes that a real client sends. */
async function captureHello(servername?: string) {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const client = connectTls({ host: '127.0.0.1', port, servername }).on('error', () => {});
  const [socket] = await once(server, 'connection');
  const [bytes] = await once(socket, 'data');
  client.destroy();
  server.close();
  return bytes as Buffer;
}

test('the name of a site is read from the start of a connection, in pieces too', async () => {
  const hello = await captureHello('Api.Example.com');
  assert.equal(readTlsName(hello), 'api.example.com');
  for (const length of [0, 3, 5, 8, 60, hello.length - 1])
    assert.equal(readTlsName(hello.subarray(0, length)), undefined, String(length));
  const half = Math.floor((hello.length - 5) / 2);
  const records = [hello.subarray(5, 5 + half), hello.subarray(5 + half)].map((part) =>
    Buffer.concat([Buffer.from([22, 3, 1, part.length >> 8, part.length & 255]), part]),
  );
  assert.equal(readTlsName(Buffer.concat(records)), 'api.example.com');
  assert.equal(readTlsName(await captureHello()), null);
  assert.equal(readTlsName(Buffer.from('GET / HTTP/1.1\r\n')), null);
  assert.equal(readTlsName(Buffer.alloc(40_000, 22)), null);
  // Whatever an app sends, nothing is thrown.
  for (let index = 5; index < hello.length; index += 1) {
    const broken = Buffer.from(hello);
    broken[index] = 255;
    readTlsName(broken);
  }
});

test('what is shown as the name of a site can only be one', () => {
  for (const name of ['example.com', 'a_b.example', 'localhost']) assert.ok(isHostName(name), name);
  for (const name of ['', 'a b', '<b>', 'a..b', 'a\nb', 'x'.repeat(254)]) assert.ok(!isHostName(name), name);
});

test('keys and users in the name of a site are left out', () => {
  for (const name of [
    'api.example.com',
    'rr5---sn-jvhja5g3-hoall.gvt1.com',
    '192.168.100.100',
    '2001:4860:4826:7700::',
  ])
    assert.equal(hideIdentifiers(name).endsWith(name.split('.').slice(-2).join('.')), true, name);
  assert.equal(hideIdentifiers('192.168.100.100'), '192.168.100.100');
  for (const part of [
    'eyjhbgcioijiuzi1nij9',
    '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
    'abcdefghijklmnopqrstuvwxyzabcdefgh',
  ])
    assert.equal(hideIdentifiers(`${part}.example.test`), '[token].example.test');
});

test('each site is told once, and not what Android itself used before the app', () => {
  const told: AndroidSite[] = [];
  const sites = new SiteList((site) => told.push(site));
  const site = { host: 'play.example', port: 443, outcome: 'reached' } as const;
  sites.add(site);
  sites.start();
  for (const seen of [site, { ...site, host: 'a.example' }, { ...site, host: 'a.example' }]) sites.add(seen);
  sites.add({ ...site, host: 'a.example', outcome: 'failed' });
  assert.deepEqual(told, [
    { ...site, host: 'a.example' },
    { ...site, host: 'a.example', outcome: 'failed' },
  ]);
  for (let index = 0; index < 500; index += 1) sites.add({ ...site, host: `s${index}.example` });
  assert.equal(told.length, 200);
});

// ---------- the gateway ----------

async function serve(context: TestContext) {
  const requests: { url?: string; host?: string; body: string }[] = [];
  const server = createHttpServer(async (incoming, outgoing) => {
    let body = '';
    for await (const chunk of incoming) body += String(chunk);
    requests.push({ url: incoming.url, host: incoming.headers.host, body });
    outgoing.setHeader('Set-Cookie', ['a=1', 'b=2']).end('Hello');
  });
  server.on('upgrade', (incoming, socket) => {
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n\r\n${incoming.url}`);
    socket.pipe(socket);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => (server.closeAllConnections(), server.close()));
  return { requests, port: (server.address() as AddressInfo).port };
}

async function open(context: TestContext, localPorts: number[] = [], isPublic?: (address: string) => boolean) {
  const sites: AndroidSite[] = [];
  const gateway = await openGateway({ localPorts, isPublic, onSite: (site) => sites.push(site) });
  context.after(gateway.close);
  /** Sends the texts one after another, and gives everything that came back before the end or 300 ms of silence. */
  const talk = async (...texts: string[]) => {
    const socket = connect({ host: '127.0.0.1', port: gateway.port }).on('error', () => {});
    let answer = '';
    socket.on('data', (bytes) => (answer += String(bytes)));
    for (const text of texts) {
      socket.write(text);
      await Promise.race([once(socket, 'data'), once(socket, 'close'), sleep(1000)]);
    }
    socket.setTimeout(300, () => socket.destroy());
    if (!socket.destroyed) await once(socket, 'close');
    return answer;
  };
  return { sites, talk, gateway };
}

test('the gateway reaches the named ports of this Mac, and no other place at home', async (context) => {
  const { port } = await serve(context);
  const { port: other } = await serve(context);
  const { talk, sites } = await open(context, [port]);
  const get = 'GET / HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n';
  assert.match(await talk(`CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`, get), /^HTTP\/1.1 200 .*Hello/s);
  assert.deepEqual(sites, [], 'the ports of the user are known already');
  for (const place of [
    `127.0.0.1:${other}`,
    `[::1]:${other}`,
    `localhost:${port}`,
    `127.0.0.2:${port}`,
    `[::ffff:127.0.0.1]:${port}`,
    '192.168.1.1:80',
    '10.0.0.1:443',
    '169.254.169.254:80',
    'nonsense',
    '1.1.1.1:65536',
    '1.1.1.1:0',
    `192.168.1.1:${'9'.repeat(310)}`,
    '1.1.1.1:',
    '',
  ])
    assert.match(await talk(`CONNECT ${place} HTTP/1.1\r\n\r\n`), /^HTTP\/1.1 4\d\d /, place);
  assert.ok(sites.some(({ host, outcome }) => host === '192.168.1.1' && outcome === 'blocked'));
  assert.ok(sites.every(({ outcome }) => outcome === 'blocked'));
});

test('plain HTTP is judged by where its name leads', async (context) => {
  const { port, requests } = await serve(context);
  const send = (host: string) =>
    `POST http://${host}:${port}/a?b=1 HTTP/1.1\r\nHost: shop.example\r\nProxy-Connection: x\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi`;
  const strict = await open(context, [port]);
  // A public name can lead home. `localhost` stands for one here.
  assert.equal(await strict.talk(send('localhost')), '', 'no answer that could pass for one of the server');
  assert.equal(requests.length, 0);
  assert.deepEqual(strict.sites, [{ host: 'localhost', port, outcome: 'blocked' }]);
  const loose = await open(context, [], (address) => address === '127.0.0.1');
  const answer = await loose.talk(send('localhost'));
  assert.match(answer, /^HTTP\/1.1 200 .*a=1.*b=2.*Hello/s);
  assert.deepEqual(requests, [{ url: '/a?b=1', host: 'shop.example', body: 'hi' }]);
  assert.deepEqual(loose.sites, [{ host: 'localhost', port, outcome: 'reached' }]);
  for (const target of ['/', 'https://localhost/', 'ftp://localhost/', 'http://'])
    assert.equal(await loose.talk(`GET ${target} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`), '', target);
  const upgrade = `GET http://localhost:${port}/live HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`;
  assert.match(await loose.talk(upgrade, 'ping'), /101 Switching.*\/live.*ping/s);
});

test('no answer of a server can end the gateway, and a refused request hears nothing at all', async (context) => {
  const answers = ['HTTP/1.1 099 X', 'HTTP/1.1 200 OK\u007f', 'HTTP/1.1 200 OK\r\nBad\u0001: x', 'nonsense'];
  const server = createServer((socket) => {
    socket.on('error', () => {}).once('data', () => socket.end(`${answers.shift()}\r\nContent-Length: 0\r\n\r\n`));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const { talk } = await open(context, [], (address) => address === '127.0.0.1');
  const get = (host: string) => `GET http://${host}:${port}/ HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`;
  while (answers.length) await talk(get('127.0.0.1'));
  const { talk: talkStrict } = await open(context);
  const waiting = get('127.0.0.1').replace('GET', 'POST').replace('\r\n\r\n', '\r\nExpect: 100-continue\r\n\r\n');
  assert.equal(await talkStrict(waiting), '');
  const { port: goodPort, requests } = await serve(context);
  const upload = waiting.replaceAll(String(port), String(goodPort)).replace('Host', 'Content-Length: 2\r\nHost');
  assert.match(await talk(upload, 'hi'), /100 Continue.*200 OK.*Hello/s);
  assert.equal(requests[0]!.body, 'hi');
});

test('nothing stays open for an app that has gone, or after the gateway', async (context) => {
  const opened = new Set<unknown>();
  const server = createServer((socket) => {
    opened.add(socket);
    socket
      .on('error', () => {})
      .on('close', () => opened.delete(socket))
      .resume();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const { gateway } = await open(context, [port], (address) => address === '127.0.0.1');
  const upgrade = 'Connection: Upgrade\r\nUpgrade: websocket\r\n';
  const send = async (text: string, isStaying: boolean) => {
    const socket = connect({ host: '127.0.0.1', port: gateway.port }).on('error', () => {});
    await once(socket, 'connect');
    socket.write(text, () => isStaying || socket.destroy());
  };
  const texts = [
    `GET http://localhost:${port}/ HTTP/1.1\r\nHost: a\r\n\r\n`,
    `GET http://localhost:${port}/ HTTP/1.1\r\nHost: a\r\n${upgrade}\r\n`,
    `CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`,
  ];
  for (const text of texts) for (let count = 0; count < 5; count += 1) await send(text, false);
  await sleep(300);
  assert.equal(opened.size, 0);
  for (const text of texts) await send(text, true);
  await sleep(300);
  assert.equal(opened.size, 3);
  gateway.close();
  await sleep(100);
  assert.equal(opened.size, 0);
});

test('one connection cannot open any number of others', async (context) => {
  let count = 0;
  const server = createServer((socket) => ((count += 1), socket.on('error', () => {}).resume())).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  const { gateway } = await open(context, [], (address) => address === '127.0.0.1');
  const socket = connect({ host: '127.0.0.1', port: gateway.port }).on('error', () => {});
  socket.write(
    `GET http://localhost:${(server.address() as AddressInfo).port}/ HTTP/1.1\r\nHost: a\r\n\r\n`.repeat(900),
  );
  await sleep(800);
  assert.ok(count <= 500, String(count));
});

test('of several requests on one connection, those that wait end with it too', async (context) => {
  let openCount = 0;
  const server = createServer((socket) => {
    openCount += 1;
    socket
      .on('error', () => {})
      .on('close', () => (openCount -= 1))
      .resume();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const request = `GET http://localhost:${port}/ HTTP/1.1\r\nHost: a\r\n\r\n`;
  for (const isGatewayFirst of [false, true]) {
    const { gateway } = await open(context, [], (address) => address === '127.0.0.1');
    const socket = connect({ host: '127.0.0.1', port: gateway.port }).on('error', () => {});
    await once(socket, 'connect');
    socket.write(request.repeat(15));
    await sleep(150);
    assert.ok(openCount > 1);
    if (isGatewayFirst) gateway.close();
    else socket.destroy();
    await sleep(150);
    assert.equal(openCount, 0);
  }
});

test('a site is named by its certificate request, and one that does not answer is told as failed', async (context) => {
  const { port } = await serve(context);
  const { sites, gateway, talk } = await open(context, [], (address) => address === '127.0.0.1');
  const socket = connect({ host: '127.0.0.1', port: gateway.port });
  socket.write(`CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`);
  await once(socket, 'data');
  socket.write(await captureHello('api.example.com'));
  await once(socket, 'close');
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const { port: closedPort } = free.address() as AddressInfo;
  await new Promise((resolve) => free.close(resolve));
  assert.match(await talk(`CONNECT 127.0.0.1:${closedPort} HTTP/1.1\r\n\r\n`), /^HTTP\/1.1 502/);
  assert.deepEqual(sites, [
    { host: 'api.example.com', port, outcome: 'reached' },
    { host: '127.0.0.1', port: closedPort, outcome: 'failed' },
  ]);
});

test(
  'with internet the sandbox leaves the emulator the gateway only',
  { skip: process.platform !== 'darwin' },
  async (context) => {
    const [gateway, named] = [await serve(context), await serve(context)];
    const { probe } = describeSides('/private/tmp/probe-wall-test', 0, 5640);
    const wall = confineGuest(probe, { ports: [named.port], gatewayPort: gateway.port });
    const reach = (host: string, port: number) =>
      spawnSync('/usr/bin/sandbox-exec', ['-p', wall, '/usr/bin/nc', '-zv', '-G', '2', host, String(port)], {
        encoding: 'utf8',
        timeout: 10_000,
      });
    assert.equal(reach('127.0.0.1', gateway.port).status, 0);
    for (const [host, port] of [
      ['127.0.0.1', named.port],
      ['1.1.1.1', 443],
      ['1.1.1.1', 53],
    ] as const)
      assert.match(reach(host, port).stderr, /not permitted/, `${host}:${port}`);
    assert.equal(wall.match(/allow network/g)?.length, 2);
  },
);

// ---------- the session ----------

test('the switch belongs to the run: replays get it, and the sites are kept', async (context) => {
  let now = 0;
  context.mock.method(systemClock, 'now', () => now);
  context.mock.method(systemClock, 'sleep', async (durationMs: number) => {
    now += durationMs;
  });
  const opened: (AppNetwork | undefined)[] = [];
  const site: AndroidSite = { host: 'api.example.com', port: 443, outcome: 'reached' };
  let news = 'first';
  const openAndroidDevice: OpenAndroidDevice = async (_apk, _signal, network) => {
    opened.push(network);
    let count = 0;
    const node = { enabled: true, clickable: true, description: '', box: { x: 2, y: 4, w: 30, h: 12 } };
    const read = async () => ({
      nodes: [
        { ...node, id: 'a:id/add', text: String(count) },
        { ...node, id: 'a:id/news', text: news },
      ],
    });
    return {
      build: { packageName: 'a', signer: 'a', digest: 'd' },
      read,
      reset: () => ((count = 0), read()),
      act: async () => void (count += 2),
      sites: () => [site],
      close: async () => {},
    };
  };
  const dataDir = mkdtempSync(join(tmpdir(), 'android-internet-'));
  const engine = await startEngine({ dataDir, openAndroidDevice, harnesses: [], verifyReplays: 1 });
  context.after(async () => {
    await engine.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const { rpc } = engine;
  const launch: AndroidLaunchInput = {
    apk: '/a.apk',
    instructions: '',
    maxMinutes: 5,
    hasInternet: true,
    journey: { actions: [{ kind: 'tap', target: 'id/add' }], check: { target: 'id/add', expected: '1' } },
  };
  const { id } = await rpc('android.launch', launch);
  while (!(await rpc('session.get', { id })).endedAt) await sleep(5);
  const session = await rpc('session.get', { id });
  assert.equal(session.androidHasInternet, true);
  assert.deepEqual(session.androidSites, [site]);
  const [finding] = session.findings;
  assert.equal(finding!.verification, 'Verified');
  // Online, another first screen may mean other data, so it gives no verdict.
  news = 'second';
  const compared = await rpc('android.verify', { id: finding!.id, apk: '/a.apk' });
  assert.equal(compared.verification, 'Verification error');
  assert.deepEqual(opened, [networkOf(launch), networkOf(launch)]);
});

test('a reset command needs a server that the app can reach', () => {
  const input = {
    apk: '/a.apk',
    instructions: '',
    maxMinutes: 5,
    modelRef: 'a:b/c',
    resetCommand: './reset.sh',
  };
  assert.ok(androidInput.safeParse({ ...input, hasInternet: true }).success);
  assert.ok(!androidInput.safeParse(input).success);
});

test('only a tester with internet hears that its actions are real', () => {
  const [offline, online] = [false, true].map((hasInternet) => androidPromptFor({ isSignedIn: false, hasInternet }));
  assert.match(offline!, /emulator without internet\. .*missing connection are expected/);
  assert.match(online!, /emulator with internet, so what you do there is real/);
  assert.doesNotMatch(online!, /without internet|missing connection/);
});

test('the permissions that an app would ask for are found, and nothing that could be a command', () => {
  const dump = [
    '    requested permissions:',
    '      android.permission.INTERNET',
    '      runtime permissions:',
    '        android.permission.POST_NOTIFICATIONS: granted=false, flags=[ USER_SENSITIVE_WHEN_GRANTED]',
    '        android.permission.CAMERA: granted=true, flags=[]',
    '        dev.app.OWN: granted=false',
    '',
    '    other: granted=false',
  ];
  assert.deepEqual(listMissingPermissions(dump.join('\n')), ['android.permission.POST_NOTIFICATIONS', 'dev.app.OWN']);
  assert.deepEqual(listMissingPermissions('      runtime permissions:\n        a;reboot: granted=false\n'), []);
  assert.deepEqual(listMissingPermissions(''), []);
});

test('an app that Android ended with another one did not crash', () => {
  const kill = (name: string, reason: string) =>
    `12-30 22:08:42.095   508   914 I am_kill : [0,3732,${name},0,${reason}]`;
  const google =
    'depends on provider com.google.android.gms/.fonts.provider.FontsProvider in dying proc gms (adj -10000)';
  const crash = '12-30 22:09:00.000   508   914 I am_crash: [0,3732,dev.app,8,java.lang.RuntimeException,x,A.java,1]';
  assert.ok(endedWithAnother(kill('dev.app', google), 'dev.app'));
  for (const log of [
    '',
    kill('dev.app.other', google),
    kill('dev.app', 'stop dev.app'),
    `${kill('dev.app', google)}\n${crash}`,
  ])
    assert.ok(!endedWithAnother(log, 'dev.app'), log);
});
