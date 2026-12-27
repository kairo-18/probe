import { isTesterActive, type MockSession, type MockTester, type MockWorld } from './mock-world.ts';
import { reportFinding, toConsoleEntry, toEvent, toMap, toNetworkEntry, toSummary } from './recording.ts';

export const pushSession = (world: MockWorld, session: MockSession): void =>
  world.push({ type: 'session', session: toSummary(world, session) });

/** Lets one second pass for every running tester. */
export function advanceOneSecond(world: MockWorld): void {
  world.now += 1000;
  for (const session of world.sessions) {
    const running = session.testers.filter((tester) => tester.status === 'running');
    if (!running.length) continue;
    // Every tester has to move, so no short-circuiting here.
    const hasChanged = running.map((tester) => advanceTester(world, session, tester)).includes(true);
    if (hasChanged) world.push({ type: 'map', sessionId: session.id, map: toMap(world, session) });

    const hasEnded = !session.testers.some(isTesterActive);
    if (hasEnded) {
      session.endedAt = world.now;
      session.endReason = 'completed';
    }
    if (hasChanged || hasEnded) pushSession(world, session);
  }
}

/** Takes the next step when its time has come. Returns whether anything changed. */
function advanceTester(world: MockWorld, session: MockSession, tester: MockTester): boolean {
  const nextStep = world.scripts[tester.script][tester.stepIndex + 1];
  if (!nextStep) {
    tester.status = 'done';
    return true;
  }
  tester.clockSeconds++;
  if (tester.clockSeconds < nextStep.seconds) return false;
  tester.stepIndex++;

  const sessionId = session.id;
  const finding = reportFinding(world, session, tester, nextStep);
  const consoleEntry = toConsoleEntry(tester, nextStep);
  const request = toNetworkEntry(session, tester, nextStep);
  const event = toEvent(world, session, tester, nextStep);
  if (event.kind === 'act') {
    const { testerId, k, verb, target, box } = event;
    world.push({ type: 'action', sessionId, action: { testerId, k, verb, target, box, remark: '' } });
  }
  world.push({ type: 'event', sessionId, event });
  if (consoleEntry) world.push({ type: 'console', sessionId, entry: consoleEntry });
  if (request) world.push({ type: 'network', sessionId, entry: request });
  if (finding) world.push({ type: 'finding', sessionId, finding: { ...finding }, isNew: true });
  applyQueuedNotes(world, session, tester);
  return true;
}

/** A message from the user reaches the tester after the step in progress. */
function applyQueuedNotes(world: MockWorld, session: MockSession, tester: MockTester): void {
  for (const note of tester.notes) {
    if (note.status !== 'queued') continue;
    note.status = 'applied';
    world.push({ type: 'steer', sessionId: session.id, note: { ...note } });
  }
}
