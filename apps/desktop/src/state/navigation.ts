import { isActive, nextBug } from '../lib/select.ts';
import type { ViewId } from '../lib/shortcuts.ts';
import { loadProjectOverview } from './project-overview.ts';
import { data } from './data-store.ts';
import { pause, seek } from './player.ts';
import { testerIndexOf } from './selection.ts';
import { knownSessionOf, loadSessionDetail } from './session-details.ts';
import { type ProjectTab, showToast, ui, type UiState } from './ui.ts';

export function showView(view: ViewId, changes: Partial<UiState> = {}): void {
  pause();
  ui.set((state) => ({
    view,
    pinnedStep: null,
    ...(state.isNarrow ? { showSidebarWhenNarrow: false, showRightPanelWhenNarrow: false } : {}),
    ...changes,
  }));
}

export function selectSession(sessionId: string, view: ViewId, changes: Partial<UiState> = {}): void {
  seek(0);
  showView(view, {
    sessionId,
    testerIndex: 0,
    verificationFilter: '',
    mapView: null,
    selectedNodeId: null,
    selectedJourney: '',
    steerText: '',
    steerAll: false,
    ...changes,
  });
  void loadSessionDetail(sessionId);
}

export function openProject(projectId: string, projectTab: ProjectTab): void {
  showView('project', { projectId, projectTab });
  void loadProjectOverview(projectId);
}

/** Live while it runs, findings afterwards. */
export function openSession(id: string): void {
  const session = data.get().sessions.find((candidate) => candidate.id === id);
  if (!session) return;
  selectSession(id, isActive(session) ? 'live' : 'findings', { selectedFindingId: null, findingFilter: 'open' });
}

let hasOpenedFirstSession = false;
/** Shows a running session, else the latest one, else the form for a new one. */
export function openFirstSession(): void {
  const { sessions } = data.get();
  const session = sessions.find(isActive) ?? sessions[0];
  const isFirstTime = !hasOpenedFirstSession;
  hasOpenedFirstSession = true;
  if (!session) {
    ui.set((state) => ({ sessionId: null, view: state.view === 'settings' ? 'settings' : 'new' }));
    return;
  }
  // The user already went somewhere while the engine started: select the session but stay there.
  if (isFirstTime && ui.get().view !== 'live') {
    ui.set({ sessionId: session.id });
    void loadSessionDetail(session.id);
    return;
  }
  openSession(session.id);
}

/** Shows the bug itself, whichever filter it is under now. */
export async function openFinding(findingId: string, sessionId = knownSessionOf(findingId)): Promise<void> {
  const owner = sessionId ?? (await searchSessionOf(findingId));
  if (!owner) {
    showToast('That bug is no longer stored.');
    return;
  }
  if (owner !== ui.get().sessionId) selectSession(owner, 'findings');
  await loadSessionDetail(owner);
  if (ui.get().sessionId !== owner) return;
  const finding = data.get().details[owner]?.findings.find((candidate) => candidate.id === findingId);
  showView('findings', {
    verificationFilter: '',
    selectedFindingId: findingId,
    findingFilter: finding?.triage ?? 'open',
  });
}

async function searchSessionOf(findingId: string): Promise<string | undefined> {
  for (const session of data.get().sessions) {
    await loadSessionDetail(session.id);
    if (knownSessionOf(findingId)) return session.id;
  }
  return undefined;
}

/** probe://<session>?t=<seconds> */
export async function openRecordingLink(url: string): Promise<void> {
  const [, linkedId, query = ''] = /^probe:\/\/([^/?#]+)[^?]*(?:\?(.*))?$/i.exec(url) ?? [];
  const session = data.get().sessions.find((candidate) => candidate.id.toLowerCase() === linkedId?.toLowerCase());
  if (!session) {
    showToast('That recording is no longer stored.');
    return;
  }
  const rawSeconds = Number(new URLSearchParams(query).get('t') ?? 0);
  const position = Number.isFinite(rawSeconds) ? Math.max(0, rawSeconds * 1000) : 0;
  selectSession(session.id, 'replay');
  await loadSessionDetail(session.id);
  if (ui.get().sessionId !== session.id) return;

  // Links are made from bugs: show the tester that found the one at this position.
  const nearestBug = nextBug(data.get().details[session.id]?.findings ?? [], position - 1500);
  const isAtLink = nearestBug && Math.abs(nearestBug.t - position) < 2000;
  ui.set({ testerIndex: isAtLink ? testerIndexOf(session, nearestBug.testerId) : 0 });
  seek(position);
}
