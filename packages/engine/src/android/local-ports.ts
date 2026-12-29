import { once } from 'node:events';
import { connect } from 'node:net';
import { z } from 'zod';

const MAX_PORTS = 5;
/** ADB servers and emulators of the developer, then Probe's own emulator, ADB server and helpers. */
const RESERVED: [number, number][] = [
  [5037, 5037],
  [5554, 5585],
  [5640, 5641],
  [16_100, 16_119],
];
const isReserved = (port: number) => RESERVED.some(([first, last]) => port >= first && port <= last);

/** Android does not let `adb reverse` listen below 1024. */
export const localPorts = z
  .array(z.int().min(1024, 'Use a port from 1024 to 65535.').max(65_535, 'Use a port from 1024 to 65535.'))
  .max(MAX_PORTS, `An app can use up to ${MAX_PORTS} local ports.`)
  .refine((ports) => !ports.some(isReserved), 'That port belongs to Android tools. Use the port of your own server.')
  .refine((ports) => new Set(ports).size === ports.length, 'Name each port once.');

/** Without its server the app would show errors that are not bugs. */
export async function requireListening(ports: number[], ownPort: number) {
  // Those of a stored session could be from a version with other rules.
  localPorts.parse(ports);
  if (ports.includes(ownPort)) throw Error(`Port ${ownPort} belongs to Probe. Use the port of your own server.`);
  for (const port of ports) {
    if (!(await isListening(port)))
      throw Error(`Nothing answers on 127.0.0.1:${port}. Start the server of your app first.`);
  }
}

async function isListening(port: number) {
  const socket = connect({ host: '127.0.0.1', port });
  try {
    await once(socket, 'connect', { signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  } finally {
    socket.destroy();
  }
}
