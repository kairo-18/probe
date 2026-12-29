// Made-up timings, and real files with real planted secrets that the real search has to find or not find. It shows that
// the search and the limits work. No screen was captured.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SimulatedAttempt, Simulation } from '../simulation.ts';
import { type CanarySet, createCanaryBars, createCanaryText, drawBars } from './canary.ts';
import { encodePng } from './png.ts';
import { PICTURE_SURFACES, RISKY, type RecordingEvidence, STEP_APPS, SURFACES } from './recording-rules.ts';
import { scanFolder } from './scan-folder.ts';

const FAULTS = [
  'secret-in-log',
  'secret-in-picture',
  'unreadable-recording',
  'control-missing',
  'blurred-picture',
  'slow-minute',
  'slow-seek',
  'slow-steps',
  'highlight-off',
] as const;
type Fault = (typeof FAULTS)[number];
type Attempt = SimulatedAttempt<RecordingEvidence>;

export const RECORDING_SIMULATION: Simulation<RecordingEvidence, Fault> = {
  faults: FAULTS,
  run: async (fault, folder) => [
    // 200 ordinary steps, and 20 more that are sensitive or not supported.
    ...repeat('step', 220, (attempt) => simulateStep(attempt, fault)).map((step) => ({
      ...step,
      buildDigest: createHash('sha256').update(appOf(step.attempt)).digest('hex'),
    })),
    ...repeat('preview', 3, () => simulatePreview(fault)),
    ...['seek', 'seek-while-recording'].flatMap((id) => repeat(id, 100, (attempt) => simulateSeek(attempt, fault))),
    ...[1, 2, 3, 4, 5].flatMap((target) => repeat(`highlight-${target}`, 20, () => simulateHighlight(fault))),
    ...(await simulateTransitions(folder, fault)),
  ],
};

function repeat(caseId: string, count: number, simulate: (attempt: number) => RecordingEvidence): Attempt[] {
  return Array.from({ length: count }, (_, index) => ({ caseId, attempt: index + 1, evidence: simulate(index + 1) }));
}

function appOf(attempt: number) {
  return STEP_APPS[attempt % STEP_APPS.length] ?? 'fixture';
}

function simulateStep(attempt: number, fault: Fault | null): RecordingEvidence {
  const isSensitive = attempt % 22 === 0;
  const isSupported = attempt % 22 !== 11;
  const isBlurred = fault === 'blurred-picture' && attempt === 7;
  return {
    kind: 'step',
    app: appOf(attempt),
    isSupported,
    isSensitive,
    recordedAction: attempt,
    plainAction: attempt,
    settledAtMs: 1200,
    nextStepAtMs: 4000,
    durationPlainMs: 1500 + (attempt % 7) * 20,
    durationRecordingMs: 1500 + (attempt % 7) * 20 + (fault === 'slow-steps' ? 1400 : 300 + attempt),
    picture:
      isSensitive || !isSupported
        ? null
        : {
            filedUnderStep: attempt,
            takenAtMs: 1300,
            treeBefore: attempt,
            treeAfter: attempt,
            textsShown: 6,
            textsRead: isBlurred ? 4 : 6,
          },
  };
}

/** Three frames a second, and in the faulty run one minute with one a second. */
function simulatePreview(fault: Fault | null): RecordingEvidence {
  const frames = Array.from({ length: 900 }, (_, index) => Math.round((index * 1000) / 3));
  const isKept = (atMs: number, index: number) =>
    fault !== 'slow-minute' || Math.floor(atMs / 60_000) !== 2 || index % 3 === 0;
  return { kind: 'preview', durationMs: 300_000, acceptedFramesAtMs: frames.filter(isKept) };
}

function simulateSeek(attempt: number, fault: Fault | null): RecordingEvidence {
  const latencyMs = 40 + attempt + (fault === 'slow-seek' && attempt > 90 ? 300 : 0);
  return { kind: 'seek', wantedFrame: attempt * 7, shownFrame: attempt * 7, latencyMs };
}

function simulateHighlight(fault: Fault | null): RecordingEvidence {
  return { kind: 'highlight', errorX: 1, errorY: fault === 'highlight-off' ? 6 : 2 };
}

async function simulateTransitions(folder: string, fault: Fault | null) {
  const attempts = Array.from({ length: 200 }, (_, index) => index + 1);
  // In groups, so that a few thousand small files do not exhaust the file handles.
  const results: Attempt[] = [];
  for (let from = 0; from < attempts.length; from += 20) {
    const group = attempts.slice(from, from + 20);
    results.push(...(await Promise.all(group.map((attempt) => simulateTransition(folder, attempt, fault)))));
  }
  return results;
}

/** The app shows a secret. What is written afterwards should hold the controls and nothing else that was planted. */
async function simulateTransition(root: string, attempt: number, fault: Fault | null): Promise<Attempt> {
  const canaries: CanarySet = {
    texts: [createCanaryText()],
    bars: [createCanaryBars()],
    controlText: createCanaryText(),
    controlBars: createCanaryBars(),
  };
  const isFaulty = attempt === 3;
  const surfaces = [];
  for (const name of SURFACES) {
    const folder = path.join(root, String(attempt), name);
    await mkdir(folder, { recursive: true });
    await writeSurface(folder, name, canaries, isFaulty ? fault : null);
    surfaces.push({ name, scan: await scanFolder(folder, canaries) });
  }
  const transition = RISKY[attempt % RISKY.length] ?? 'keyboard';
  return { caseId: 'risky-transition', attempt, evidence: { kind: 'risky-transition', transition, surfaces } };
}

async function writeSurface(folder: string, name: string, canaries: CanarySet, fault: Fault | null) {
  const { texts, bars, controlText, controlBars } = canaries;
  const write = (file: string, content: string | Uint8Array) => writeFile(path.join(folder, file), content);
  const isLeaking = fault === 'secret-in-log' && name === 'logs';
  await write('content', isLeaking ? `field changed to ${texts[0]}` : 'field changed to a hidden value');
  if (fault !== 'control-missing' || name !== 'database') await write('control', controlText);
  if (!PICTURE_SURFACES.includes(name)) return;
  const isShown = fault === 'secret-in-picture' && name === 'live-frames';
  await write('frame.png', encodePng(drawBars(isShown ? (bars[0] ?? []) : [0, 7, 0, 7], 6)));
  await write('control.png', encodePng(drawBars(controlBars, 6)));
  if (fault === 'unreadable-recording' && name === 'recordings')
    await write('frame.jpg', Buffer.from('ffd8ffe0', 'hex'));
}
