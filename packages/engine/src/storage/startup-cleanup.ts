import type { SessionSummary } from '@probe/contract';
import type { Store } from './store.ts';

const DAY_MS = 86_400_000;

/** Closes what a crashed engine left open, then removes recordings that are past their retention time. */
export function cleanUpAfterLastRun(store: Store) {
  endInterruptedSessions(store);
  endInterruptedVerifications(store);
  removeExpiredSessions(store);
  store.removeAbandonedSealedDevices();
}

function endInterruptedSessions(store: Store) {
  for (const session of store.list('sessions')) {
    if (session.endedAt || isProcessAlive(store.writerOf('sessions', session.id))) continue;
    session.endedAt = Date.now();
    session.endReason = 'error';
    for (const tester of session.testers) {
      if (!['queued', 'running', 'paused'].includes(tester.status)) continue;
      tester.status = 'stopped';
      tester.statusReason = 'Engine interrupted';
    }
    store.saveSession(session);
  }
}

function endInterruptedVerifications(store: Store) {
  for (const finding of store.list('findings')) {
    if (finding.verification !== 'Verifying') continue;
    const hasSessionEnded = store.get('sessions', finding.sessionId).endedAt;
    if (!hasSessionEnded || isProcessAlive(store.writerOf('findings', finding.id))) continue;
    store.updateFinding(finding.id, (current) => {
      if (current.verification !== 'Verifying' || isProcessAlive(store.writerOf('findings', current.id))) return;
      current.verification = 'Interrupted';
      current.verificationNote = 'Verification interrupted';
      current.runsText = `${current.replays.completed} of ${current.replays.planned} completed`;
    });
  }
}

function removeExpiredSessions(store: Store) {
  const { keepRecordings } = store.settings;
  if (keepRecordings === 'Forever') return;
  const retentionMs = parseInt(keepRecordings) * DAY_MS;
  for (const session of store.list('sessions'))
    if (isOlderThan(session, retentionMs) && !mustKeep(store, session)) store.removeSession(session.id);
}

function isOlderThan({ endedAt }: SessionSummary, ageMs: number) {
  return !!endedAt && Date.now() - endedAt > ageMs;
}

/** Saved checks depend on their original session, even for untriaged findings. */
function mustKeep(store: Store, session: SessionSummary) {
  return store
    .list('findings', session.id)
    .some((finding) => finding.triage === 'accepted' || finding.verification === 'Verifying' || !!finding.regression);
}

function isProcessAlive(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
