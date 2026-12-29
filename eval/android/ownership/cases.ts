// What G1 needs. Cases that this runner cannot do are listed too, so that a run can never look complete without them.
import path from 'node:path';
import { SetupError } from '../setup-error.ts';
import type { Checks } from './checks.ts';
import { testCoexistence } from './coexistence.ts';
import { testDriver } from './driver-pause.ts';
import { testDriverInterruption, testInterruptions } from './interruption.ts';
import { testPause } from './pause.ts';
import { type Tools, prepareAppium, prepareSide } from './setup.ts';
import { type SidePair, describeSides, portsOfSlot } from './side.ts';

interface RunnableCase {
  id: string;
  /** Cases of one lane run one after the other. Only the first lane has a device in the range that ADB scans. */
  lane: 1 | 2 | 3;
  consolePort: number;
  needsAppium?: true;
  run: (sides: SidePair, setup: CaseSetup, checks: Checks) => Promise<void>;
}

export interface CaseSetup {
  tools: Tools;
  apk: string;
}

export const RUNNABLE: RunnableCase[] = [
  { id: 'stand-in-probe-first', lane: 1, consolePort: 5640, run: (...input) => runCoexistence('probe', ...input) },
  // 5586 and 5587 are the first ports after the range.
  {
    id: 'stand-in-neighbour-first',
    lane: 1,
    consolePort: 5586,
    run: (...input) => runCoexistence('neighbour', ...input),
  },
  { id: 'interruption', lane: 1, consolePort: 5620, run: runInterruption },
  { id: 'pause', lane: 2, consolePort: 5682, run: runPause },
  { id: 'driver-interruption', lane: 2, consolePort: 5660, needsAppium: true, run: runDriverInterruption },
  { id: 'driver-pause', lane: 3, consolePort: 5600, needsAppium: true, run: runDriverPause },
];

const NEEDS_STUDIO = 'needs-a-separate-account-with-its-own-android-studio';
/** Needs a person in a separate macOS account, see report.md. The stand-in never replaces these. */
export const PENDING = [
  { id: 'studio-probe-first', reason: NEEDS_STUDIO },
  { id: 'studio-studio-first', reason: NEEDS_STUDIO },
];

/** The first gate is about emulators only. No phone may be connected, so this stays unproven, whatever the verdict. */
export const UNPROVEN = [{ id: 'usb-and-network-devices', reason: 'physical-devices-are-out-of-scope' }];

export const CLEANUP_CASE = 'nothing-left-behind';

/** All of them without a choice. A choice of `needsAppium` without Appium is refused, never left out unnoticed. */
export function selectCases(ids: string[], hasAppium: boolean) {
  const known = RUNNABLE.map(({ id }) => id);
  if (ids.some((id) => !known.includes(id))) throw new SetupError(`Use --case with one of: ${known.join(', ')}`);
  const selected = RUNNABLE.filter(({ id }) => ids.length === 0 || ids.includes(id));
  if (!hasAppium && selected.some(({ needsAppium }) => needsAppium)) {
    throw new SetupError('The driver cases need --appium. Without it, name the other cases with --case');
  }
  return selected;
}

export function sidesOf(testCase: RunnableCase, runFolder: string) {
  const folder = path.join(runFolder, testCase.id);
  return describeSides(folder, RUNNABLE.indexOf(testCase), testCase.consolePort);
}

export function portsOf(testCase: RunnableCase) {
  return portsOfSlot(sidesOf(testCase, '/').probe);
}

async function runCoexistence(first: 'probe' | 'neighbour', sides: SidePair, { tools }: CaseSetup, checks: Checks) {
  await prepareSide(sides.probe, tools);
  await prepareSide(sides.neighbour, tools);
  await testCoexistence(sides, first, checks);
}

async function runInterruption(sides: SidePair, { tools, apk }: CaseSetup, checks: Checks) {
  await prepareSide(sides.neighbour, tools);
  await testInterruptions(sides, { apk, prepare: (side) => prepareSide(side, tools) }, checks);
}

async function runPause({ probe }: SidePair, { tools, apk }: CaseSetup, checks: Checks) {
  await prepareSide(probe, tools);
  await testPause(probe, apk, checks);
}

async function runDriverPause(sides: SidePair, { tools, apk }: CaseSetup, checks: Checks) {
  await prepareSide(sides.probe, tools);
  await prepareSide(sides.neighbour, tools);
  const driver = await prepareAppium(sides.probe, tools);
  await testDriver(sides, { apk, driver }, checks);
}

async function runDriverInterruption({ probe }: SidePair, { tools, apk }: CaseSetup, checks: Checks) {
  await prepareSide(probe, tools);
  const driver = await prepareAppium(probe, tools);
  await testDriverInterruption(probe, { apk, driver }, checks);
}
