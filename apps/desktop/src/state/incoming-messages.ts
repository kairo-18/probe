import type { Finding, ServerMessage, SessionSummary } from '@probe/contract';
import { bridge } from '../bridge.ts';
import { plural, SEVERITY_COLOR } from '../lib/format.ts';
import { runOutcome } from '../lib/run-outcome.ts';
import { applyMessage } from './data.ts';
import { data } from './data-store.ts';
import { openFinding, openFirstSession, openSession } from './navigation.ts';
import { refreshAfter } from './project-overview.ts';
import { currentTester } from './selection.ts';
import { keepForLoadingSession, rememberFinding } from './session-details.ts';
import { showToast, ui } from './ui.ts';

const BATCH_DELAY_MS = 40;

let pendingMessages: ServerMessage[] = [];
let batchTimer: ReturnType<typeof setTimeout> | undefined;

/** Messages are applied in batches: a burst of steps costs one render. */
export function receiveMessage(message: ServerMessage): void {
  keepForLoadingSession(message);
  pendingMessages.push(message);
  batchTimer ??= setTimeout(applyPendingMessages, BATCH_DELAY_MS);
}

function applyPendingMessages(): void {
  batchTimer = undefined;
  const batch = pendingMessages;
  pendingMessages = [];
  const { details: previous, sessions: previousSessions } = data.get();
  data.set((state) => batch.reduce(applyMessage, state));
  const { view, sessionId, showDock, pinnedStep, showAllTesters, autoDockSession, dismissedDocks } = ui.get();
  if (
    view === 'live' &&
    sessionId &&
    !showAllTesters &&
    !showDock &&
    autoDockSession !== sessionId &&
    !dismissedDocks.has(sessionId) &&
    pinnedStep === null &&
    batch.some(
      (message) =>
        message.type === 'console' &&
        message.sessionId === sessionId &&
        message.entry.level === 'error' &&
        message.entry.testerId === currentTester()?.id,
    )
  ) {
    ui.set({ autoDockSession: sessionId, dockTab: 'console' });
  }
  for (const message of batch) {
    if (message.type === 'session') announceEnd(message.session, previousSessions);
    if (message.type !== 'finding') continue;
    const { finding, sessionId, isNew } = message;
    rememberFinding(finding.id, sessionId);
    const before = previous[sessionId]?.findings.find((known) => known.id === finding.id);
    if (isNew) announceBug(finding);
    else if (before?.verification === 'Verifying') announceVerdict(finding);
  }
  refreshAfter(batch);
  leaveRemovedSession();
}

/** Tells that a run is over. After "Stop all" the user knows. */
function announceEnd(session: SessionSummary, previousSessions: readonly SessionSummary[]): void {
  const wasRunning = previousSessions.some((known) => known.id === session.id && !known.endedAt);
  if (!wasRunning || !session.endedAt || session.endReason === 'user-stopped') return;
  const { title, color } = runOutcome(session);
  const bugs = plural(session.bugCount, 'bug') + ' found';
  const review = { label: 'Review findings', run: () => openSession(session.id) };
  const { view, sessionId } = ui.get();
  // These views of the session show the result themselves.
  const isShown = sessionId === session.id && (view === 'live' || view === 'findings');
  if (!isShown) showToast(`${title} · ${session.name} · ${bugs}`, review, color, 'news');
  if (data.get().settings.notifyCritical && !document.hasFocus())
    bridge?.notify({ title: `${title}: ${bugs}`, body: session.name, sessionId: session.id });
}

/** A run verifies many bugs, which is only worth telling when nothing else is. A check of a fix always is. */
function announceVerdict({ id, sessionId, title, verification }: Finding): void {
  const isGone = verification === 'No longer reproduces';
  if ((verification !== 'Verified' && !isGone) || (!isGone && ui.get().toasts.length)) return;
  const review = { label: 'Review', run: () => void openFinding(id, sessionId) };
  showToast(`${isGone ? verification : 'Verified'} · ${title}`, review, 'var(--success)', 'news');
}

function leaveRemovedSession(): void {
  const { sessionId } = ui.get();
  const isStillThere = data.get().sessions.some((session) => session.id === sessionId);
  if (sessionId && !isStillThere) openFirstSession();
}

/** Only what is worth an interruption. Others show in the timeline and the bug count. */
function announceBug(finding: Finding): void {
  const { id, sessionId, severity, title } = finding;
  if (severity !== 'Critical' && severity !== 'High') return;
  const review = { label: 'Review', run: () => void openFinding(id, sessionId) };
  showToast(`${severity} bug found: ${title}`, review, SEVERITY_COLOR[severity], 'bug');
  if (severity === 'Critical' && data.get().settings.notifyCritical && !document.hasFocus())
    bridge?.notify({ title: 'Critical bug found', body: title, findingId: id });
}
