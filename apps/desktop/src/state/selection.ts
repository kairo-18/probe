import type { Finding, ProbeEvent, SessionSummary, Tester } from '@probe/contract';
import { bySeverity, filterFindings, sessionClock } from '../lib/select.ts';
import type { SessionData } from './data.ts';
import { data, engineNow } from './data-store.ts';
import { setRecordingEnd } from './player.ts';
import { ui, type UiState } from './ui.ts';

const SHORTEST_RECORDING_MS = 10_000;

export const currentSession = (): SessionSummary | undefined => {
  const { sessionId } = ui.get();
  return data.get().sessions.find((session) => session.id === sessionId);
};

export const currentTester = (): Tester | undefined => {
  const session = currentSession();
  return session?.testers[Math.min(ui.get().testerIndex, session.testers.length - 1)];
};

export const currentDetail = (): SessionData | undefined => {
  const { sessionId } = ui.get();
  return sessionId ? data.get().details[sessionId] : undefined;
};

export const currentSteps = (): ProbeEvent[] => {
  const tester = currentTester();
  return (tester && currentDetail()?.events[tester.id]) || [];
};

/** Position of a tester in its session, or the first one when it is unknown. */
export const testerIndexOf = (session: SessionSummary, testerId: string): number =>
  Math.max(
    0,
    session.testers.findIndex((tester) => tester.id === testerId),
  );

export const isCompactFindings = (state: UiState) =>
  state.isNarrow || state.windowWidth - (state.showSidebar ? state.sidebarWidth : 0) < 824;

/** Findings under the current filter, most severe first. */
export const visibleFindings = (): Finding[] =>
  filterFindings(bySeverity(currentDetail()?.findings ?? []), ui.get().findingFilter).filter(
    (finding) => !ui.get().verificationFilter || finding.verification === ui.get().verificationFilter,
  );
export const selectedFinding = (): Finding | undefined => {
  const findings = visibleFindings();
  return (
    findings.find((finding) => finding.id === ui.get().selectedFindingId) ??
    (isCompactFindings(ui.get()) ? undefined : findings[0])
  );
};

export const recordingEnd = (session: SessionSummary | undefined): number =>
  Math.max(SHORTEST_RECORDING_MS, session ? sessionClock(session, engineNow()) : 0);
setRecordingEnd(() => recordingEnd(currentSession()));
