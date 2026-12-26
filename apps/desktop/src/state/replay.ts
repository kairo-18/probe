import type { Finding } from '@probe/contract';
import { nextBug, stepIndexAt } from '../lib/select.ts';
import { showView } from './navigation.ts';
import { player, seek, togglePlay } from './player.ts';
import { currentDetail, currentSession, currentSteps, testerIndexOf } from './selection.ts';
import { showToast, ui } from './ui.ts';

/** Playback starts this long before a bug, so that one sees how it came about. */
const LEAD_IN_MS = 8000;

/** Moves the playhead forward or back by a number of steps. */
export function moveBySteps(count: number): void {
  const steps = currentSteps();
  if (!steps.length) return;
  const target = stepIndexAt(steps, player.get().positionMs) + count;
  seek(steps[Math.max(0, Math.min(steps.length - 1, target))]!.t);
}

export function seekToNextBug(): void {
  const session = currentSession();
  const finding = nextBug(currentDetail()?.findings ?? [], player.get().positionMs);
  if (!session || !finding) {
    showToast('No bugs in this recording yet.');
    return;
  }
  seek(finding.t);
  ui.set({ testerIndex: testerIndexOf(session, finding.testerId) });
}

export function replayFinding(finding: Finding): void {
  const session = currentSession();
  if (!session) return;
  showView('replay', { testerIndex: testerIndexOf(session, finding.testerId) });
  seek(finding.t - LEAD_IN_MS);
  player.set({ speed: 1 });
  if (!prefersReducedMotion()) togglePlay();
}

export function replayStep(testerId: string, time: number): void {
  const session = currentSession();
  if (!session) return;
  showView('replay', { testerIndex: testerIndexOf(session, testerId) });
  seek(time);
}

const prefersReducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
