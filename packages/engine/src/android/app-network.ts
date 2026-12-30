// What an app may reach besides its own device. The rules are enforced in the driver: network-wall.ts and gateway.ts.
import { networkInterfaces } from 'node:os';
import { requireListening } from './local-ports.ts';

export interface AppNetwork {
  /** Servers on this Mac. */
  localPorts: number[];
  /** Public addresses. Never the local network, and no other port of this Mac. */
  hasInternet: boolean;
}

export const OFFLINE: AppNetwork = { localPorts: [], hasInternet: false };

export const networkOf = ({ localPorts = [], hasInternet = false }: Partial<AppNetwork>): AppNetwork => ({
  localPorts,
  hasInternet,
});

/** Its data can then change between two starts, without the app doing anything. */
export const hasOutsideData = ({ localPorts, hasInternet }: AppNetwork) => hasInternet || localPorts.length > 0;

/** Without its network the app would show errors that are not bugs. */
export async function requireNetwork({ localPorts, hasInternet }: AppNetwork, ownPort: number) {
  await requireListening(localPorts, ownPort);
  if (hasInternet && !isConnected())
    throw Error('This computer is not connected to a network. Connect it, or switch the internet off for this app.');
}

const isConnected = () =>
  Object.values(networkInterfaces()).some((addresses) =>
    addresses?.some(({ internal, scopeid }) => !internal && !scopeid),
  );
