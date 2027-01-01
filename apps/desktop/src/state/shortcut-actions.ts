import type { Finding } from '@probe/contract';
import { isAndroidSession } from '../lib/android.ts';
import { sessionViewsOf } from '../lib/session-views.ts';
import type { Action, SessionViewId } from '../lib/shortcuts.ts';
import { openAgentDialog, openExportDialog } from './finding-dialogs.ts';
import { triageSelected } from './findings.ts';
import { fitMap, panMap, zoomMap } from './map-canvas.ts';
import { showView } from './navigation.ts';
import { togglePlay } from './player.ts';
import { moveBySteps, replayFinding, seekToNextBug } from './replay.ts';
import { currentSession, selectedFinding, visibleFindings } from './selection.ts';
import { togglePauseAll } from './testers.ts';
import { toggleDock, toggleRightPanel, toggleSidebar, ui } from './ui.ts';

const PAN_DISTANCE = 60;
const ZOOM_STEP = 0.1;

/** What each shortcut does. An action that returns false did not apply, and leaves the key to the browser. */
const ACTIONS: Record<Action, () => boolean | void> = {
  palette: () => ui.set({ palette: { query: '', index: 0 } }),
  escape: closeTopmost,
  launch: () => false, // The form submits itself.

  live: () => showSessionView('live'),
  replay: () => showSessionView('replay'),
  findings: () => showSessionView('findings'),
  map: () => showSessionView('map'),
  new: () => showView('new'),
  settings: () => showView('settings'),

  sidebar: toggleSidebar,
  panel: toggleRightPanel,
  dock: () => onlyForWeb(toggleDock),
  grid: () => onlyForWeb(() => ui.set((state) => ({ showAllTesters: !state.showAllTesters, pinnedStep: null }))),

  pauseAll: togglePauseAll,
  nextTester: selectNextTester,

  play: togglePlay,
  prevStep: () => moveBySteps(-1),
  nextStep: () => moveBySteps(1),
  nextBug: seekToNextBug,

  nextFinding: () => moveFindingSelection(1),
  prevFinding: () => moveFindingSelection(-1),
  accept: () => triageSelected('accepted'),
  dismiss: () => triageSelected('dismissed'),
  send: () => onlyForWeb(() => withSelectedFinding((finding) => openAgentDialog([finding.id]))),
  export: () => withSelectedFinding((finding) => openExportDialog([finding.id])),
  watch: () => withSelectedFinding(replayFinding),

  panLeft: () => panMap(PAN_DISTANCE, 0),
  panRight: () => panMap(-PAN_DISTANCE, 0),
  panUp: () => panMap(0, PAN_DISTANCE),
  panDown: () => panMap(0, -PAN_DISTANCE),
  zoomIn: () => zoomMap(ZOOM_STEP),
  zoomOut: () => zoomMap(-ZOOM_STEP),
  zoomFit: () => fitMap(),
};

/** Returns false when the action did not apply. */
export const performAction = (action: Action): boolean => ACTIONS[action]() !== false;

function closeTopmost(): boolean {
  const { palette, dialog, menu, pinnedStep, isNarrow, showSidebarWhenNarrow, showRightPanelWhenNarrow } = ui.get();
  if (menu) ui.set({ menu: null });
  else if (palette || dialog) ui.set({ palette: null, dialog: null });
  else if (isNarrow && showSidebarWhenNarrow) toggleSidebar();
  else if (isNarrow && showRightPanelWhenNarrow) toggleRightPanel();
  else if (pinnedStep !== null) ui.set({ pinnedStep: null });
  else return false;
  return true;
}

/** Android sessions have one tester, no browser console, and bugs that no coding agent can replay. */
function onlyForWeb(act: () => boolean | void): boolean | void {
  const session = currentSession();
  return session && isAndroidSession(session) ? false : act();
}

function showSessionView(view: SessionViewId): boolean {
  const session = currentSession();
  if (!session || !sessionViewsOf(session).includes(view)) return false;
  showView(view);
  return true;
}

function selectNextTester(): void {
  const testerCount = currentSession()?.testers.length ?? 0;
  if (!testerCount) return;
  ui.set((state) => ({
    testerIndex: (Math.min(state.testerIndex, testerCount - 1) + 1) % testerCount,
    pinnedStep: null,
  }));
}

function moveFindingSelection(offset: number): void {
  const findings = visibleFindings();
  const selected = selectedFinding();
  const next = findings[(selected ? findings.indexOf(selected) : -1) + offset];
  if (next) ui.set({ selectedFindingId: next.id });
}

function withSelectedFinding(act: (finding: Finding) => void): boolean {
  const finding = selectedFinding();
  if (finding) act(finding);
  return !!finding;
}
