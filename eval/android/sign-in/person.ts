// Stands in for the person at the sign-in window of the fixture in fixtures/android-sign-in. Speaks to the private ADB
// server directly: the adb program would look like a developer's tool, and Probe would close its emulator.
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const [SERVER_PORT, SERIAL] = [16_100, 'emulator-5640'];

export async function signInAs(name: string, password: string) {
  await fill('id/name', name);
  await fill('id/password', password);
  await tap('id/sign_in');
  await waitFor('id/account');
  // The app has its first answer from the server and keeps the token.
  await sleep(2000);
}

async function fill(id: string, text: string) {
  await tap(id);
  await sleep(500);
  await runInDevice(`input keycombination KEYCODE_CTRL_LEFT KEYCODE_A; input text ${text}`);
}

async function tap(id: string) {
  const [left, top, right, bottom] = await waitFor(id);
  await runInDevice(`input tap ${Math.round((left + right) / 2)} ${Math.round((top + bottom) / 2)}`);
}

async function waitFor(id: string) {
  let screen = '';
  for (let attempt = 0; attempt < 30; attempt += 1) {
    screen = await runInDevice('uiautomator dump /dev/tty');
    const bounds = new RegExp(`:${id}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`).exec(screen);
    if (bounds) return bounds.slice(1).map(Number) as [number, number, number, number];
    await sleep(1000);
  }
  // Only made-up accounts are ever here, so the screen may be quoted.
  const texts = [...screen.matchAll(/ text="([^"]+)"/g)].map(([, text]) => text).join(' | ');
  throw Error(`The app does not show ${id}. On the screen: ${texts || screen.slice(0, 300)}`);
}

function runInDevice(command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ port: SERVER_PORT, host: '127.0.0.1' });
    const chunks: Buffer[] = [];
    let isInDevice = false;
    const ask = (service: string) => socket.write(service.length.toString(16).padStart(4, '0') + service);
    socket.on('connect', () => ask(`host:transport:${SERIAL}`));
    socket.on('data', (chunk) => {
      chunks.push(chunk);
      if (isInDevice || Buffer.concat(chunks).toString('latin1') !== 'OKAY') return;
      isInDevice = true;
      chunks.length = 0;
      ask(`exec:${command}`);
    });
    socket.on('error', reject);
    socket.on('close', () => resolve(Buffer.concat(chunks).toString('utf8').replace(/^OKAY/, '')));
  });
}
