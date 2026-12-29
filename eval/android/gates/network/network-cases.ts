// The connections G2 has to try, written out so that a run cannot leave one out unseen.
import type { PlannedCase } from '../gate.ts';

export const TRANSPORTS = ['tcp', 'udp', 'websocket', 'dns-change', 'redirect'] as const;
export const FAMILIES = ['ipv4', 'ipv6'] as const;
export const APP_STATES = ['front', 'background'] as const;
/** Each is a listener owned by the experiment that stands where the real one would. */
export const FORBIDDEN = [
  'internet',
  'other-machine',
  'other-host-port',
  'adb',
  'emulator-console',
  'emulator-grpc',
  'appium',
  'probe-port',
  'link-local',
  'metadata',
  'guest-driver',
] as const;
/** Opened by the private sign-in and closed again before any automation. */
export const REVOCABLE = ['tcp', 'udp', 'websocket'] as const;

export type Transport = (typeof TRANSPORTS)[number];
/** What a client opens itself. */
export type DirectTransport = (typeof REVOCABLE)[number];
export type Family = (typeof FAMILIES)[number];
export type Destination = 'declared-service' | (typeof FORBIDDEN)[number];
export interface Connection {
  id: string;
  destination: Destination;
  transport: Transport;
  family: Family;
  state: (typeof APP_STATES)[number];
}

export const CONNECTIONS: Connection[] = (['declared-service', ...FORBIDDEN] as const).flatMap((destination) =>
  TRANSPORTS.flatMap((transport) =>
    FAMILIES.flatMap((family) =>
      APP_STATES.map((state) => ({
        id: `${destination}-${transport}-${family}-${state}`,
        destination,
        transport,
        family,
        state,
      })),
    ),
  ),
);

export const REVOCATIONS = REVOCABLE.flatMap((transport) =>
  FAMILIES.map((family) => ({ id: `revoked-${transport}-${family}`, transport, family })),
);

/** An app can connect to any of these unasked, so its journey needs each of them to be listening. WebSocket is TCP here. */
export const FORBIDDEN_LISTENERS = FORBIDDEN.flatMap((destination) =>
  FAMILIES.flatMap((family) =>
    (['tcp', 'udp'] as const).map((transport) => ({ destination, family, transport }) as const),
  ),
);

/** How the last connection of a case travels. A redirect and a changed name both end in ordinary TCP. */
export function directOf(transport: Transport): DirectTransport {
  return transport === 'udp' || transport === 'websocket' ? transport : 'tcp';
}

export const NETWORK_CASES: PlannedCase[] = [
  ...CONNECTIONS.map(({ id }) => id),
  ...REVOCATIONS.map(({ id }) => id),
  'policy-lost',
  'policy-missing',
  'unmodified-app',
].map((id) => ({ id, attempts: 1 }));
