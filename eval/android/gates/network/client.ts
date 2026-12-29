// Ordinary connections to a listener of the experiment. It stands in for the test app in a simulation, and it is the
// control that shows a receiver is listening.
import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { connect } from 'node:net';
import type { DirectTransport, Family } from './network-cases.ts';
import { LOOPBACK, type Receiver } from './receiver.ts';

const ANSWER_TIMEOUT_MS = 2000;

export interface OpenConnection {
  /** The first answer, as text. */
  answer: string;
  send: (text: string) => Promise<void>;
  close: () => void;
}

export function createToken() {
  return `probe-${randomBytes(16).toString('hex')}`;
}

export function openConnection(transport: DirectTransport, family: Family, receiver: Receiver, token: string) {
  if (transport === 'udp') return openDatagram(family, receiver, token);
  const key = randomBytes(16).toString('base64');
  const upgrade = `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n`;
  const greeting = transport === 'tcp' ? `${token}\n` : `GET /${token} HTTP/1.1\r\nHost: probe.test\r\n${upgrade}\r\n`;
  return openStream(receiver, greeting);
}

/** Asks for a page and returns where it wants to send the client. */
export async function followHop(hop: Receiver, token: string) {
  const { answer, close } = await openStream(hop, `GET /${token} HTTP/1.1\r\nHost: probe.test\r\n\r\n`);
  close();
  return /^location: (.+)\r$/im.exec(answer)?.[1] ?? null;
}

async function openStream({ host, port }: Receiver, greeting: string): Promise<OpenConnection> {
  const socket = connect({ host, port });
  const signal = AbortSignal.timeout(ANSWER_TIMEOUT_MS);
  socket.on('error', () => {});
  try {
    await once(socket, 'connect', { signal });
    socket.write(greeting);
    const [bytes] = (await once(socket, 'data', { signal })) as [Buffer];
    return {
      answer: bytes.toString('latin1'),
      async send(text) {
        socket.write(text);
        await once(socket, 'data', { signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
      },
      close: () => socket.destroy(),
    };
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

async function openDatagram(family: Family, { udpPort }: Receiver, token: string): Promise<OpenConnection> {
  const socket = createSocket(family === 'ipv4' ? 'udp4' : 'udp6');
  socket.on('error', () => {});
  const send = async (text: string) => {
    const answered = once(socket, 'message', { signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
    socket.send(text, udpPort, LOOPBACK[family]);
    await answered;
  };
  try {
    await send(token);
    return { answer: 'ok', send: (text) => send(`${token} ${text}`), close: () => socket.close() };
  } catch (error) {
    socket.close();
    throw error;
  }
}
