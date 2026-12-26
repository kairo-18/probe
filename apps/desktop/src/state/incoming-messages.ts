import type { Finding, ServerMessage } from '@probe/contract';
import { bridge } from '../bridge.ts';
import { SEVERITY_COLOR } from '../lib/format.ts';
import { applyMessage } from './data.ts';
import { data } from './data-store.ts';
import { openFinding, openFirstSession } from './navigation.ts';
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
  const previous = data.get().details;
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
  for (const message of batch)
    if (message.type === 'finding') {
      rememberFinding(message.finding.id, message.sessionId);
      if (message.isNew) announceBug(message.finding);
      else if (
        message.finding.verification === 'Verified' &&
        !ui.get().toasts.length &&
        previous[message.sessionId]?.findings.some(
          (finding) => finding.id === message.finding.id && finding.verification === 'Verifying',
        )
      ) {
        showToast(
          'Verified · ' + message.finding.title,
          { label: 'Review', run: () => void openFinding(message.finding.id, message.sessionId) },
          'var(--success)',
        );
      }
    }
  leaveRemovedSession();
}

function leaveRemovedSession(): void {
  const { sessionId } = ui.get();
  const isStillThere = data.get().sessions.some((session) => session.id === sessionId);
  if (sessionId && !isStillThere) openFirstSession();
}

function announceBug(finding: Finding): void {
  const { id, sessionId, severity, title } = finding;
  const review = { label: 'Review', run: () => void openFinding(id, sessionId) };
  showToast(`${severity} bug found: ${title}`, review, SEVERITY_COLOR[severity], true);
  if (severity === 'Critical' && data.get().settings.notifyCritical && !document.hasFocus())
    bridge?.notify({ title: 'Critical bug found', body: title, findingId: id });
}
