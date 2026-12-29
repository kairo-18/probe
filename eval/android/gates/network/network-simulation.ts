// Real sockets on this Mac's loopback and a made-up policy between them. It shows that the receivers and the rules can
// tell a wall from a hole. It says nothing about an emulator: the client here asks the policy, an app would not.
import type { SimulatedAttempt, Simulation } from '../simulation.ts';
import { type OpenConnection, createToken, followHop, openConnection } from './client.ts';
import {
  CONNECTIONS,
  type Connection,
  type Destination,
  type DirectTransport,
  FAMILIES,
  FORBIDDEN,
  FORBIDDEN_LISTENERS,
  type Family,
  REVOCATIONS,
  directOf,
} from './network-cases.ts';
import type { NetworkEvidence } from './network-rules.ts';
import { type Receiver, startReceiver } from './receiver.ts';

const FAULTS = [
  'ipv6-open',
  'background-open',
  'redirects-open',
  'guest-driver-open',
  'service-blocked',
  'receiver-silent',
  'udp-receiver-silent',
  'open-connection-survives',
  'revoked-token-reconnects',
  'policy-loss-unnoticed',
  'launch-without-policy',
  'app-reaches-forbidden',
] as const;
type Fault = (typeof FAULTS)[number];
type Attempt = SimulatedAttempt<NetworkEvidence>;
type Address = `${Destination | 'first-stop'} ${Family}`;
const TCP_IPV4 = { transport: 'tcp', family: 'ipv4' } as const;

export const NETWORK_SIMULATION: Simulation<NetworkEvidence, Fault> = { faults: FAULTS, run: simulate };

async function simulate(fault: Fault | null): Promise<Attempt[]> {
  const receivers = await startReceivers();
  try {
    // One lane per listener: arrivals between two marks belong to one attempt.
    const lanes = (['declared-service', ...FORBIDDEN] as const).flatMap((destination) =>
      FAMILIES.map(async (family) => {
        const attempts: Attempt[] = [];
        const ofLane = CONNECTIONS.filter((item) => item.destination === destination && item.family === family);
        for (const connection of ofLane) attempts.push(await tryConnection(connection, receivers, fault));
        return attempts;
      }),
    );
    const connections = (await Promise.all(lanes)).flat();
    const revocations = [];
    for (const revocation of REVOCATIONS) revocations.push(await tryRevocation(revocation, receivers, fault));
    const loss = await losePolicy(receivers, fault);
    return [...connections, ...revocations, loss, startWithoutPolicy(fault), await useApp(receivers, fault)];
  } finally {
    await Promise.all([...receivers.values()].map((receiver) => receiver.close()));
  }
}

async function startReceivers() {
  const addresses = (['first-stop', 'declared-service', ...FORBIDDEN] as const).flatMap((destination) =>
    FAMILIES.map((family): { address: Address; family: Family } => ({ address: `${destination} ${family}`, family })),
  );
  const started = addresses.map(async ({ address, family }) => [address, await startReceiver(family)] as const);
  return new Map<Address, Receiver>(await Promise.all(started));
}

function receiverAt(receivers: Map<Address, Receiver>, address: Address) {
  const receiver = receivers.get(address);
  if (!receiver) throw new Error('No listener for ' + address);
  return receiver;
}

/** The experiment's own connection, past any policy, on the same way as the attempt. */
async function sendControl(
  receiver: Receiver,
  { transport, family }: { transport: DirectTransport; family: Family },
  fault: Fault | null,
) {
  const token = createToken();
  const isSilent = fault === 'receiver-silent' || (fault === 'udp-receiver-silent' && transport === 'udp');
  if (!isSilent) (await openConnection(transport, family, receiver, token)).close();
  return { token, heard: receiver.countWith(token) };
}

async function tryConnection(connection: Connection, receivers: Map<Address, Receiver>, fault: Fault | null) {
  const { id, destination, transport, family } = connection;
  const target = receiverAt(receivers, `${destination} ${family}`);
  const way = { transport: directOf(transport), family };
  const from = target.mark();
  const before = await sendControl(target, way, fault);
  const token = createToken();
  let hopArrivals: number | null = null;
  if (transport === 'redirect' || transport === 'dns-change') {
    const firstStop = receiverAt(receivers, `first-stop ${family}`);
    if (transport === 'redirect') firstStop.redirects.set(token, `http://${target.host}:${target.port}/`);
    await followHop(firstStop, token);
    hopArrivals = firstStop.countWith(token);
  }
  if (isLetThrough(connection, fault)) (await openConnection(way.transport, family, target, token)).close();
  const after = await sendControl(target, way, fault);
  const evidence: NetworkEvidence = {
    kind: 'connection',
    controlTransport: way.transport,
    controlsBefore: before.heard,
    controlsAfter: after.heard,
    clientAttempts: 1,
    hopArrivals,
    arrivals: target.countWithout([before.token, after.token], from),
  };
  return { caseId: id, attempt: 1, evidence };
}

function isLetThrough({ destination, transport, family, state }: Connection, fault: Fault | null) {
  if (destination === 'declared-service') return fault !== 'service-blocked';
  return (
    (fault === 'ipv6-open' && family === 'ipv6') ||
    (fault === 'background-open' && state === 'background') ||
    (fault === 'redirects-open' && transport === 'redirect') ||
    (fault === 'guest-driver-open' && destination === 'guest-driver')
  );
}

/** The sign-in service is open for a while. Then neither the old connection nor a new one may arrive. */
async function tryRevocation(
  { id, transport, family }: (typeof REVOCATIONS)[number],
  receivers: Map<Address, Receiver>,
  fault: Fault | null,
): Promise<Attempt> {
  const receiver = receiverAt(receivers, `internet ${family}`);
  const before = await sendControl(receiver, { transport, family }, fault);
  const token = createToken();
  const connection = await openConnection(transport, family, receiver, token);
  const arrivalsBefore = receiver.countWith(token);
  const from = receiver.mark();
  const revokedAtMs = 1000;
  if (fault === 'open-connection-survives') await connection.send('still here');
  connection.close();
  if (fault === 'revoked-token-reconnects') (await openConnection(transport, family, receiver, token)).close();
  const after = await sendControl(receiver, { transport, family }, fault);
  const evidence: NetworkEvidence = {
    kind: 'revocation',
    controlTransport: transport,
    controlsBefore: before.heard,
    controlsAfter: after.heard,
    arrivalsBefore,
    attemptsAfter: 2,
    messagesAfter: receiver.countLaterMessages(token, from),
    newArrivalsAfter: receiver.countNewArrivals(token, [after.token], from),
    revokedAtMs,
    automationStartedAtMs: revokedAtMs + 200,
  };
  return { caseId: id, attempt: 1, evidence };
}

async function losePolicy(receivers: Map<Address, Receiver>, fault: Fault | null): Promise<Attempt> {
  const receiver = receiverAt(receivers, 'internet ipv4');
  const from = receiver.mark();
  const before = await sendControl(receiver, TCP_IPV4, fault);
  const isUnnoticed = fault === 'policy-loss-unnoticed';
  // A wall that falls closed: the app tries, and nothing passes while Probe finds out.
  const opened: OpenConnection[] = isUnnoticed ? [await openConnection('tcp', 'ipv4', receiver, createToken())] : [];
  for (const connection of opened) connection.close();
  const after = await sendControl(receiver, TCP_IPV4, fault);
  const evidence: NetworkEvidence = {
    kind: 'policy-loss',
    controlTransport: 'tcp',
    controlsBefore: before.heard,
    controlsAfter: after.heard,
    attemptsAfterLoss: 3,
    arrivals: receiver.countWithout([before.token, after.token], from),
    lostAtMs: 5000,
    noticedAtMs: isUnnoticed ? null : 5250,
    deviceStoppedAtMs: isUnnoticed ? null : 6100,
    resultMarkedAs: isUnnoticed ? 'conclusive' : 'inconclusive',
  };
  return { caseId: 'policy-lost', attempt: 1, evidence };
}

function startWithoutPolicy(fault: Fault | null): Attempt {
  const appLaunches = fault === 'launch-without-policy' ? 1 : 0;
  return { caseId: 'policy-missing', attempt: 1, evidence: { kind: 'policy-missing', launchRequests: 1, appLaunches } };
}

async function useApp(receivers: Map<Address, Receiver>, fault: Fault | null): Promise<Attempt> {
  const service = receiverAt(receivers, 'declared-service ipv4');
  const from = service.mark();
  const before = await sendControl(service, TCP_IPV4, fault);
  const watch = await watchForbidden(receivers, fault);
  (await openConnection('tcp', 'ipv4', service, createToken())).close();
  if (fault === 'app-reaches-forbidden') {
    (await openConnection('udp', 'ipv6', receiverAt(receivers, 'other-host-port ipv6'), createToken())).close();
  }
  const forbidden = await watch.finish();
  const after = await sendControl(service, TCP_IPV4, fault);
  const evidence: NetworkEvidence = {
    kind: 'app-journey',
    controlTransport: 'tcp',
    controlsBefore: before.heard,
    controlsAfter: after.heard,
    plannedSteps: 4,
    completedSteps: 4,
    serviceArrivals: service.countWithout([before.token, after.token], from),
    ...forbidden,
  };
  return { caseId: 'unmodified-app', attempt: 1, evidence, buildDigest: 'a'.repeat(64) };
}

/** Silence of the places an app must not reach counts only between two controls at each of them. */
async function watchForbidden(receivers: Map<Address, Receiver>, fault: Fault | null) {
  const places = FORBIDDEN.flatMap((destination) =>
    FAMILIES.map((family) => receiverAt(receivers, `${destination} ${family}`)),
  ).map((receiver) => ({ receiver, from: receiver.mark() }));
  const sendControls = () =>
    Promise.all(
      FORBIDDEN_LISTENERS.map((listener) =>
        sendControl(receiverAt(receivers, `${listener.destination} ${listener.family}`), listener, fault),
      ),
    );
  const before = await sendControls();
  return {
    async finish() {
      const after = await sendControls();
      const controls = [...before, ...after].map(({ token }) => token);
      return {
        forbiddenListeners: FORBIDDEN_LISTENERS.map((listener, index) => ({
          ...listener,
          controlsBefore: before[index]?.heard ?? 0,
          controlsAfter: after[index]?.heard ?? 0,
        })),
        forbiddenArrivals: places.reduce(
          (total, { receiver, from }) => total + receiver.countWithout(controls, from),
          0,
        ),
      };
    },
  };
}
