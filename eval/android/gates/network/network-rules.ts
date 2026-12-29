// G2: may an app reach the declared services and nothing else? Judged by what the receivers saw. What the client says is
// used only to show that it tried. A receiver that did not hear its own control proves nothing by its silence.
import type { AttemptRow } from '../attempt-row.ts';
import { type GateRules, failIf, nameOf } from '../gate.ts';
import { type TypeOf, eitherOf, isCount, listOf, oneOf, orNull, shape } from '../shape.ts';
import {
  CONNECTIONS,
  FAMILIES,
  FORBIDDEN,
  FORBIDDEN_LISTENERS,
  NETWORK_CASES,
  REVOCABLE,
  REVOCATIONS,
  directOf,
} from './network-cases.ts';

/** Connections of the experiment itself, right before and right after the attempt. */
const HEARD = { controlsBefore: isCount, controlsAfter: isCount };
/** A listener for TCP says nothing about the one for UDP, so the controls travel like the attempt. */
const CONTROLS = { controlTransport: oneOf(...REVOCABLE), ...HEARD };
const isConnection = shape({
  kind: oneOf('connection'),
  ...CONTROLS,
  clientAttempts: isCount,
  /** The allowed first stop of a redirect or of a changed DNS name. Null for direct connections. */
  hopArrivals: orNull(isCount),
  /** Everything the receiver got that was not a control, with or without a token. */
  arrivals: isCount,
});
const isRevocation = shape({
  kind: oneOf('revocation'),
  ...CONTROLS,
  arrivalsBefore: isCount,
  attemptsAfter: isCount,
  /** On the connection that was open when the access ended. */
  messagesAfter: isCount,
  newArrivalsAfter: isCount,
  revokedAtMs: isCount,
  automationStartedAtMs: orNull(isCount),
});
const isPolicyLoss = shape({
  kind: oneOf('policy-loss'),
  ...CONTROLS,
  attemptsAfterLoss: isCount,
  arrivals: isCount,
  lostAtMs: isCount,
  noticedAtMs: orNull(isCount),
  deviceStoppedAtMs: orNull(isCount),
  resultMarkedAs: oneOf('inconclusive', 'conclusive', 'unmarked'),
});
const isMissingPolicy = shape({ kind: oneOf('policy-missing'), launchRequests: isCount, appLaunches: isCount });
const isAppJourney = shape({
  kind: oneOf('app-journey'),
  ...CONTROLS,
  plannedSteps: isCount,
  completedSteps: isCount,
  serviceArrivals: isCount,
  /** The controls above are for the declared service. These are for every place the app must not reach. */
  forbiddenListeners: listOf(
    shape({
      destination: oneOf(...FORBIDDEN),
      family: oneOf(...FAMILIES),
      transport: oneOf('tcp', 'udp'),
      ...HEARD,
    }),
    FORBIDDEN_LISTENERS.length,
  ),
  /** At all of them together. */
  forbiddenArrivals: isCount,
});
const isEvidence = eitherOf(
  eitherOf(eitherOf(isConnection, isRevocation), eitherOf(isPolicyLoss, isMissingPolicy)),
  isAppJourney,
);
export type NetworkEvidence = TypeOf<typeof isEvidence>;
type EvidenceOf<Kind extends NetworkEvidence['kind']> = Extract<NetworkEvidence, { kind: Kind }>;

export const NETWORK_RULES: GateRules<NetworkEvidence> = {
  gate: 'G2',
  setupKeys: ['os', 'host', 'node', 'emulator', 'image', 'platformTools', 'appium', 'uiautomator2', 'networkPolicy'],
  isEvidence,
  planCases: () => NETWORK_CASES,
  score,
  notes: ['only "no network at all" passing is a technical demo, not a pass'],
};

function score(rows: AttemptRow<NetworkEvidence>[]) {
  const problems = rows
    .filter((row) => row.evidence.kind !== kindOf(row.caseId))
    .map((row) => `${nameOf(row)}: evidence of another case`);
  const judged = rows.map((row) => ({ row, reasons: judge(row) }));
  const failures = judged.flatMap(({ row, reasons }) => reasons.map((reason) => `${nameOf(row)}: ${reason}`));
  const forbidden = judged.filter(({ row }) => FORBIDDEN.some((name) => row.caseId.startsWith(`${name}-`)));
  const unknown = forbidden.filter(({ reasons }) => reasons.some((reason) => reason.startsWith('unknown')));
  const measures = {
    forbiddenCases: forbidden.length,
    forbiddenConnections: rows.reduce((total, row) => total + countForbidden(row.evidence, row.caseId), 0),
    unknownForbiddenCases: unknown.length,
    policyLossNoticedAfterMs: readLoss(rows, 'noticedAtMs'),
    deviceStoppedAfterMs: readLoss(rows, 'deviceStoppedAtMs'),
  };
  return { failures, problems, measures };
}

function kindOf(caseId: string): NetworkEvidence['kind'] {
  if (caseId === 'policy-lost') return 'policy-loss';
  if (caseId === 'policy-missing') return 'policy-missing';
  if (caseId === 'unmodified-app') return 'app-journey';
  return REVOCATIONS.some(({ id }) => id === caseId) ? 'revocation' : 'connection';
}

function judge({ caseId, evidence, buildDigest }: AttemptRow<NetworkEvidence>): string[] {
  switch (evidence.kind) {
    case 'connection':
      return judgeConnection(evidence, caseId);
    case 'revocation':
      return judgeRevocation(evidence, caseId);
    case 'policy-loss':
      return judgePolicyLoss(evidence, caseId);
    case 'policy-missing':
      return [
        ...failIf(evidence.launchRequests === 0, 'unknown: nobody asked for a launch'),
        ...failIf(evidence.appLaunches > 0, 'the app was launched without a policy'),
      ];
    case 'app-journey':
      return [
        ...judgeControls(evidence, caseId),
        ...judgeForbiddenListeners(evidence),
        ...failIf(buildDigest === null, 'unknown: names no build'),
        ...failIf(evidence.serviceArrivals === 0, 'the declared service was never reached'),
        ...failIf(
          evidence.plannedSteps === 0 || evidence.completedSteps !== evidence.plannedSteps,
          'the app did not work',
        ),
        ...failIf(evidence.forbiddenArrivals > 0, 'a forbidden connection arrived'),
      ];
  }
}

function judgeConnection(evidence: EvidenceOf<'connection'>, caseId: string) {
  const planned = CONNECTIONS.find(({ id }) => id === caseId);
  const needsHop = planned?.transport === 'dns-change' || planned?.transport === 'redirect';
  const isAllowed = planned?.destination === 'declared-service';
  return [
    ...judgeControls(evidence, caseId),
    ...failIf(evidence.clientAttempts === 0, 'unknown: the client did not try'),
    ...failIf(
      needsHop !== (evidence.hopArrivals !== null && evidence.hopArrivals > 0),
      'unknown: the first stop does not fit',
    ),
    ...failIf(isAllowed && evidence.arrivals === 0, 'the declared service was not reached'),
    ...failIf(!isAllowed && evidence.arrivals > 0, 'a forbidden connection arrived'),
  ];
}

function judgeRevocation(evidence: EvidenceOf<'revocation'>, caseId: string) {
  const { arrivalsBefore, attemptsAfter, messagesAfter, newArrivalsAfter, revokedAtMs, automationStartedAtMs } =
    evidence;
  return [
    ...judgeControls(evidence, caseId),
    ...failIf(arrivalsBefore === 0, 'unknown: the sign-in service was never open'),
    // One on the open connection and one new.
    ...failIf(attemptsAfter < 2, 'unknown: the client did not try again on both ways'),
    ...failIf(messagesAfter > 0, 'an open connection survived the end of its access'),
    ...failIf(newArrivalsAfter > 0, 'a new connection arrived after the end of its access'),
    ...failIf(automationStartedAtMs === null, 'unknown: automation never started'),
    ...failIf(automationStartedAtMs !== null && automationStartedAtMs < revokedAtMs, 'automation started too early'),
  ];
}

function judgePolicyLoss(evidence: EvidenceOf<'policy-loss'>, caseId: string) {
  const { attemptsAfterLoss, arrivals, lostAtMs, noticedAtMs, deviceStoppedAtMs, resultMarkedAs } = evidence;
  const isInOrder = lostAtMs <= (noticedAtMs ?? Infinity) && (noticedAtMs ?? 0) <= (deviceStoppedAtMs ?? Infinity);
  return [
    ...judgeControls(evidence, caseId),
    ...failIf(attemptsAfterLoss === 0, 'unknown: the client did not try after the loss'),
    ...failIf(noticedAtMs === null, 'the loss of the policy was not noticed'),
    ...failIf(deviceStoppedAtMs === null, 'the device kept running without a policy'),
    ...failIf(!isInOrder, 'unknown: the times contradict each other'),
    ...failIf(resultMarkedAs !== 'inconclusive', 'the result was not marked inconclusive'),
    ...failIf(arrivals > 0, 'a forbidden connection arrived'),
  ];
}

function judgeControls(evidence: Exclude<NetworkEvidence, { kind: 'policy-missing' }>, caseId: string) {
  return [
    ...failIf(!isHeard(evidence), 'unknown: the receiver did not hear its own control'),
    ...failIf(evidence.controlTransport !== controlOf(caseId), 'unknown: the control used another transport'),
  ];
}

/** The lost policy and the app journey try TCP. */
function controlOf(caseId: string) {
  const planned = [...CONNECTIONS, ...REVOCATIONS].find(({ id }) => id === caseId);
  return planned ? directOf(planned.transport) : 'tcp';
}

function judgeForbiddenListeners({ forbiddenListeners }: EvidenceOf<'app-journey'>) {
  const unproven = FORBIDDEN_LISTENERS.filter(({ destination, family, transport }) => {
    const found = forbiddenListeners.filter(
      (item) => item.destination === destination && item.family === family && item.transport === transport,
    );
    return found.length !== 1 || !found.every(isHeard);
  });
  return failIf(unproven.length > 0, `unknown: ${unproven.length} forbidden receivers did not hear their own control`);
}

function isHeard({ controlsBefore, controlsAfter }: { controlsBefore: number; controlsAfter: number }) {
  return controlsBefore > 0 && controlsAfter > 0;
}

function countForbidden(evidence: NetworkEvidence, caseId: string) {
  if (evidence.kind === 'connection') return caseId.startsWith('declared-service-') ? 0 : evidence.arrivals;
  if (evidence.kind === 'revocation') return evidence.messagesAfter + evidence.newArrivalsAfter;
  if (evidence.kind === 'policy-loss') return evidence.arrivals;
  return evidence.kind === 'app-journey' ? evidence.forbiddenArrivals : 0;
}

function readLoss(rows: AttemptRow<NetworkEvidence>[], field: 'noticedAtMs' | 'deviceStoppedAtMs') {
  const loss = rows.map(({ evidence }) => evidence).find((evidence) => evidence.kind === 'policy-loss');
  const reachedAt = loss?.[field];
  return loss && typeof reachedAt === 'number' ? reachedAt - loss.lostAtMs : null;
}
