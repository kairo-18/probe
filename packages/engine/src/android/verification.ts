import type { AndroidAction, AndroidBuild, AndroidJourney, Finding, ProbeEvent, SessionSummary } from '@probe/contract';
import { asksForPresence } from './journey/find-control.ts';
import type { ControlGuard } from './guarded-controls.ts';
import type { AndroidRunner } from './journey/run.ts';

export function makeAndroidFinding(
  session: SessionSummary,
  event: ProbeEvent,
  journey: AndroidJourney,
  actual: string,
  planned: number,
  { index = 1, title, start }: { index?: number; title?: string; start?: string } = {},
): Finding {
  const { check, actions } = journey;
  const tester = session.testers[0]!;
  return {
    android: journey,
    ...(start ? { androidStart: start } : {}),
    id: event.findingId!,
    label: 'F' + index,
    sessionId: session.id,
    testerId: tester.id,
    testerName: tester.name,
    eventId: event.id,
    k: event.k,
    t: event.t,
    title:
      title ||
      (asksForPresence(check) ? `“${check.expected}” is not on the screen` : 'Unexpected text on ' + check.target),
    severity: 'Medium',
    verification: 'Verifying',
    replays: { planned, completed: 0, reproduced: 0 },
    runsText: 'Replaying',
    triage: 'open',
    sentHistory: [],
    path: event.path,
    note: check.target,
    expected: check.expected,
    actual,
    steps: [
      `Open ${event.path}${tester.signInAs ? ` signed in as ${tester.signInAs}` : ''}`,
      ...actions.map(describeStep),
      asksForPresence(check) ? `Look for “${check.expected}”` : 'Check ' + check.target,
    ],
    ...(tester.signInAs ? { signInAs: tester.signInAs } : {}),
    evidence: [`${check.target}: ${actual}`, describeBuild('APK', session.android!), ...describeUser(session)],
    where: null,
    viewport: { w: tester.w, h: tester.h },
    screenshot: event.screenshot,
    box: event.box,
    repro: { actions: [], checks: [] },
    verificationNote: null,
    mapNodeId: null,
    createdAt: Date.now(),
  };
}

/** `role` says which APK it is. */
export function describeBuild(role: string, { digest, isCodeServed }: AndroidBuild) {
  const gap = isCodeServed ? '. Its code came from a local server, so this does not say which code ran' : '';
  return `${role} SHA-256 ${digest}${gap}`;
}

/** What Probe knows about who was signed in. */
function describeUser({ testers: [tester], android, androidUser }: SessionSummary) {
  if (!androidUser) return [];
  const confirmation = androidUser.isAccountChecked
    ? 'every start showed the text that names the account'
    : 'every start was signed in, but the account itself was not checked';
  const update =
    androidUser.buildDigest === android?.digest
      ? ''
      : `. The sign-in is from another build, SHA-256 ${androidUser.buildDigest}`;
  return [`Signed in as ${tester?.signInAs}: ${confirmation}${update}`];
}

export function describeStep(action: AndroidAction) {
  switch (action.kind) {
    case 'tap':
      return 'Tap ' + action.target;
    case 'hold':
      return 'Hold ' + action.target;
    case 'type':
      return `Type “${action.text}” into ${action.target}`;
    case 'swipe':
      return `Swipe ${action.direction}${action.target ? ` on ${action.target}` : ''}`;
    case 'back':
      return 'Go back';
  }
}

/** Another build may start with another screen, so there the first screen says nothing about the data. */
export async function verifyAndroid(
  runner: AndroidRunner,
  finding: Finding,
  planned: number,
  { isSameBuild = true, guard }: { isSameBuild?: boolean; guard?: ControlGuard } = {},
) {
  if (!finding.android) throw Error('Choose an Android finding.');
  const { reproduced, completed, note } = await runner.replay(finding.android, finding.actual, planned, {
    start: isSameBuild ? finding.androidStart : undefined,
    guard,
  });
  const wasVerified = finding.verification === 'Verified' || !!finding.wasVerified;
  const complete = completed === planned && !note;
  const verification = !complete
    ? 'Verification error'
    : reproduced === planned
      ? 'Verified'
      : reproduced === 0 && wasVerified
        ? 'No longer reproduces'
        : 'Not verified';
  return {
    verification,
    checkedAt: Date.now(),
    replays: { planned, completed, reproduced },
    runsText: reproduced + ' of ' + planned + ' replays',
    verificationNote: note || (!complete ? 'A replay was inconclusive.' : null),
  } satisfies Partial<Finding>;
}
