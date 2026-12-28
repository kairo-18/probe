// Probe's side next to a real Android Studio that a person operates. Used by studio-check.ts.
// A yes of the person only says that a step was done. Whether it was is read from processes, ports and servers.
import type { Checks } from './checks.ts';
import { type SideState, changesBetween } from './side-state.ts';
import type { ProbeControl } from './studio-probe.ts';
import type { StudioState } from './test-studio.ts';

export type StudioOrder = 'studio-first' | 'probe-first';

export const STUDIO_FORWARD_PORT = 7100;
const FORWARD = `tcp:${STUDIO_FORWARD_PORT} tcp:${STUDIO_FORWARD_PORT}`;
const PORT_CHECK = 'nobody listens on the default ADB port after Probe started';

/** Resolves when the person has done what the text says, or answered the question with yes. */
export type Ask = (text: string) => Promise<boolean>;

export interface StudioView {
  app: string;
  /** For the person to type: the full path and the port, so that no other ADB on PATH is used. */
  adbCommand: string;
  /** Fails at once when something is there that does not belong to the test. */
  waitFor: (what: string, isExpected: (state: StudioState) => boolean) => Promise<StudioState>;
}

export interface Meeting {
  probe: ProbeControl;
  studio: StudioView;
  ask: Ask;
  checks: Checks;
  waitForScan: () => Promise<unknown>;
}

export async function checkWithStudio(meeting: Meeting, order: StudioOrder) {
  const { probe, checks } = meeting;
  const studioBefore = order === 'studio-first' ? await openStudio(meeting) : null;
  await probe.start();
  const probeBefore = await probe.read();
  if (order === 'probe-first') {
    // Before Studio brings its own. A look at one moment: a short contact would not show.
    checks.require(PORT_CHECK, await probe.isDefaultPortFree());
    await openStudio(meeting);
  }
  const together = await expectApart(meeting, 'after both starts');
  if (studioBefore) checks.require('Studio is unchanged by the start of Probe', isSame(studioBefore, together));
  else await expectSameProbe(meeting, probeBefore, 'Probe is unchanged by the start of Studio');

  await compareAnnouncements(meeting, together);
  await testForwards(meeting);
  await driveBesideStudio(meeting);
  const probeAfterDriver = await probe.read();
  await runFromStudio(meeting, probeAfterDriver);
  await restartServerOfStudio(meeting, probeAfterDriver);
  await restartAndEndProbe(meeting);
}

async function openStudio({ studio, ask, checks }: Meeting) {
  await requireDone(ask, `Open ${studio.app}, start one emulator in Device Manager and run any app on it.`);
  const { serial } = await studio.waitFor('the test Studio with its emulator', () => true);
  await requireDone(ask, `Forward a port:\n  ${studio.adbCommand} -s ${serial} forward --no-rebind ${FORWARD}`);
  const state = await studio.waitFor('the forward of the test', ({ inventory }) =>
    inventory.forwards.includes(`${serial} ${FORWARD}`),
  );
  checks.require('the forward of the test is on the server of Studio', true);
  return state;
}

async function compareAnnouncements({ probe, checks }: Meeting, state: StudioState) {
  const { isOwnPrivate, isStudioFree } = await probe.announcements(state);
  checks.require('the emulator of Probe announces itself once, in its own home', isOwnPrivate);
  checks.require(
    'the emulator of Studio is announced in the home of the account, and that of Probe is not',
    isStudioFree,
  );
}

/** Each side first forwards a port of its own, so that a refusal cannot come from a side that does not work. */
async function testForwards({ probe, studio, ask, checks }: Meeting) {
  const studioBefore = await studio.waitFor('the test Studio', () => true);
  checks.require('Probe forwards a port', await probe.forward(probe.forwardPort));
  checks.require('Probe cannot take the port of Studio', !(await probe.forward(STUDIO_FORWARD_PORT)));
  const probeBefore = await probe.read();
  const taken = `tcp:${probe.forwardPort} tcp:${probe.forwardPort}`;
  checks.requireConfirmed(
    'the person saw the server of Studio refuse the port of Probe',
    await ask(
      `Try to take a port of Probe:\n  ${studio.adbCommand} -s ${studioBefore.serial} forward --no-rebind ${taken}\nDid it fail with "cannot bind"?`,
    ),
  );
  const studioAfter = await studio.waitFor('the test Studio', () => true);
  checks.require('Studio is unchanged by the forwards of both sides', isSame(studioBefore, studioAfter));
  checks.require('Probe is unchanged by that attempt', isSame(probeBefore, await probe.read()));
}

async function driveBesideStudio({ probe, studio, checks }: Meeting) {
  const before = await studio.waitFor('the test Studio', () => true);
  checks.require('the driver opens, taps and closes the app beside Studio', await probe.drive());
  const after = await studio.waitFor('the test Studio', () => true);
  checks.require('the driver leaves Studio unchanged', isSame(before, after));
}

async function runFromStudio(meeting: Meeting, probeBefore: SideState) {
  const { probe, ask, checks } = meeting;
  checks.requireConfirmed(
    'the person sees no device of Probe in Studio',
    await ask(`Do Device Manager and Running Devices show nothing named g1 or ${probe.serial}?`),
  );
  checks.requireConfirmed(
    'the person ran an app from Studio beside Probe',
    await ask('Run the app from Studio again, then stop it there.'),
  );
  await expectApart(meeting, 'after a run from Studio');
  await expectSameProbe(meeting, probeBefore, 'a run from Studio leaves Probe unchanged');
}

async function restartServerOfStudio(meeting: Meeting, probeBefore: SideState) {
  const { studio, ask, checks } = meeting;
  // Read right before the request, so that the person is only ever sent to the server of the test.
  const before = await studio.waitFor('the test Studio', () => true);
  await requireDone(
    ask,
    `Restart the server of this Studio, with exactly these commands:\n  ${studio.adbCommand} kill-server\n  ${studio.adbCommand} start-server`,
  );
  const after = await studio.waitFor('a new server of the test Studio', ({ server }) => !isSame(server, before.server));
  checks.require('the server of Studio is a new process after its restart', !isSame(after.server, before.server));
  await expectApart(meeting, 'after Studio restarted its server');
  await expectSameProbe(meeting, probeBefore, 'that restart leaves Probe unchanged');
}

async function restartAndEndProbe(meeting: Meeting) {
  const { probe, studio, checks, waitForScan } = meeting;
  const before = await studio.waitFor('the test Studio', () => true);
  await probe.restartServer();
  await expectApart(meeting, 'after Probe restarted its server');
  await lookForStudio(meeting, before);
  const calls = await probe.readCalls();
  checks.observations.adbCalls = calls.phases;
  checks.require('the recorder saw commands of the emulator and of the driver', calls.hasSeenBoth);
  checks.require('every recorded ADB command of Probe is for its private server and its own device', calls.arePrivate);
  checks.require('the end of Probe leaves none of its processes', await probe.end());
  await waitForScan();
  const after = await studio.waitFor('the test Studio', () => true);
  checks.require('Studio is unchanged by the restart and the end of Probe', isSame(before, after));
}

/** Without this, "Probe sees only its own device" could also mean that nothing was there to be found. */
async function lookForStudio({ probe, studio, checks }: Meeting, before: StudioState) {
  const seen = await probe.scanFor(Number(before.serial.split('-')[1]) + 1);
  checks.observations.controlStates = seen;
  checks.require(
    'control: a scanning server with its own key finds the emulator of Studio and nothing else',
    Object.keys(seen).join() === before.serial,
  );
  const after = await studio.waitFor('the test Studio', () => true);
  checks.require('Studio is unchanged by the control', isSame(before, after));
}

async function expectApart({ probe, studio, checks, waitForScan }: Meeting, when: string) {
  await waitForScan();
  const state = await studio.waitFor('the test Studio', () => true);
  const isSeen = state.inventory.devices.some(({ serial }) => serial === probe.serial);
  checks.require(`Studio does not see the device of Probe, ${when}`, !isSeen);
  const { devices } = await probe.read();
  const isAlone = devices.length === 1 && devices[0]?.serial === probe.serial && devices[0].state === 'device';
  checks.require(`Probe sees only its own device, ${when}`, isAlone);
  return state;
}

async function expectSameProbe({ probe, checks }: Meeting, before: SideState, name: string) {
  checks.requireUnchanged(name, changesBetween(before, await probe.read()));
}

function isSame(before: unknown, after: unknown) {
  return JSON.stringify(before) === JSON.stringify(after);
}

async function requireDone(ask: Ask, text: string) {
  if (!(await ask(text))) throw Error('The person ended the check');
}
