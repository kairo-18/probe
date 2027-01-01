import type { FindingFilter } from '../lib/select.ts';
import type { ViewId } from '../lib/shortcuts.ts';
import type { MapViewport } from '../lib/mapview.ts';
import { pushToast, type Toast, type ToastKind } from '../lib/toasts.ts';
import { createStore } from './store.ts';

const NARROW_WINDOW_WIDTH = 1024;
const SAVE_DELAY_MS = 200;
/** localStorage key. The names inside are short for historical reasons: changing them would reset people's layout. */
const STORAGE_KEY = 'probe.ui';

export type Dialog =
  | { mode: 'saveCheck'; id: string; expectedText: string }
  | { mode: 'agent'; ids: string[]; choice: string; text: string | null }
  | { mode: 'export'; ids: string[]; choice: string; text: string | null }
  | { mode: 'project'; id: string }
  | { mode: 'delete'; id: string }
  | { mode: 'restart' }
  | { mode: 'rename'; id: string }
  | { mode: 'screenshot'; id: string }
  /** Without a tester: all testers of the session. */
  | { mode: 'stop'; sessionId: string; testerId?: string };

/** A menu of the sidebar, opened with the right mouse button or its "…" button. */
export interface SidebarMenu {
  kind: 'session' | 'project';
  id: string;
  x: number;
  y: number;
}
export type ProjectTab = 'bugs' | 'checks';
export type SettingsTab = 'providers' | 'agentClis' | 'testing' | 'storage' | 'appearance' | 'shortcuts' | 'updates';

// ---------- panel sizes ----------
export type PanelSizeKey = 'sidebarWidth' | 'rightPanelWidth' | 'dockHeight';
export const PANEL_LIMITS: Record<PanelSizeKey, { min: number; max: number }> = {
  sidebarWidth: { min: 200, max: 380 },
  rightPanelWidth: { min: 280, max: 520 },
  dockHeight: { min: 90, max: 420 },
};
const DEFAULT_PANELS = {
  sidebarWidth: 248,
  rightPanelWidth: 344,
  dockHeight: 178,
  showSidebar: true,
  showRightPanel: true,
  showDock: false,
};

/** What is remembered between visits, as stored. */
interface SavedLayout {
  sideW?: number;
  rightW?: number;
  dockH?: number;
  side?: boolean;
  right?: boolean;
  dock?: boolean;
  openP?: Record<string, boolean>;
}

function readSavedLayout(): SavedLayout {
  if (new URLSearchParams(location.search).has('fresh')) return {};
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as SavedLayout;
  } catch {
    return {};
  }
}

function validSize(key: PanelSizeKey, saved: unknown): number {
  const size = Number(saved);
  if (!Number.isFinite(size) || !size) return DEFAULT_PANELS[key];
  const { min, max } = PANEL_LIMITS[key];
  return Math.max(min, Math.min(max, size));
}

// ---------- state ----------
export interface UiState {
  view: ViewId;
  /** What the user chose for wide windows. In a narrow window the `WhenNarrow` pair applies and starts closed. */
  showSidebar: boolean;
  showRightPanel: boolean;
  showDock: boolean;
  autoDockSession: string | null;
  dismissedDocks: Set<string>;
  isNarrow: boolean;
  showSidebarWhenNarrow: boolean;
  showRightPanelWhenNarrow: boolean;
  windowWidth: number;
  sidebarWidth: number;
  rightPanelWidth: number;
  dockHeight: number;
  /** By project ID. Projects not listed are open when they have sessions. */
  expandedProjects: Record<string, boolean>;

  // Selection
  sessionId: string | null;
  testerIndex: number;
  /** The project whose page is open. */
  projectId: string | null;
  projectTab: ProjectTab;
  selectedFindingId: string | null;

  // Live
  /** Step number shown instead of the live picture, or null while following live. */
  pinnedStep: number | null;
  showAllTesters: boolean;
  dockTab: 'console' | 'network';
  timelineFilter: 'all' | 'act' | 'obs';
  steerText: string;
  /** The message goes to every tester that still runs. */
  steerAll: boolean;

  // Replay
  inspectorTab: 'screenshots' | 'toolCall' | 'console' | 'network';

  // Findings
  verificationFilter: string;
  findingFilter: FindingFilter;

  // Map
  selectedNodeId: string | null;
  selectedJourney: string;
  hiddenStatuses: Record<string, boolean>;
  mapView: MapViewport | null;

  settingsTab: SettingsTab;
  toasts: Toast[];
  dialog: Dialog | null;
  menu: SidebarMenu | null;
  /** The command palette: what was typed and which result is highlighted. */
  palette: { query: string; index: number } | null;
}

const savedLayout = readSavedLayout();
export const ui = createStore<UiState>({
  view: 'live',
  showSidebar: savedLayout.side ?? true,
  showRightPanel: savedLayout.right ?? true,
  autoDockSession: null,
  dismissedDocks: new Set<string>(),
  showDock: savedLayout.dock ?? false,
  isNarrow: false,
  showSidebarWhenNarrow: false,
  showRightPanelWhenNarrow: false,
  windowWidth: 1440,
  sidebarWidth: validSize('sidebarWidth', savedLayout.sideW),
  rightPanelWidth: validSize('rightPanelWidth', savedLayout.rightW),
  dockHeight: validSize('dockHeight', savedLayout.dockH),
  expandedProjects: savedLayout.openP ?? {},
  sessionId: null,
  testerIndex: 0,
  projectId: null,
  projectTab: 'bugs',
  selectedFindingId: null,
  pinnedStep: null,
  showAllTesters: false,
  dockTab: 'console',
  timelineFilter: 'all',
  steerText: '',
  steerAll: false,
  inspectorTab: 'screenshots',
  verificationFilter: '',
  findingFilter: 'open',
  selectedNodeId: null,
  selectedJourney: '',
  hiddenStatuses: {},
  mapView: null,
  settingsTab: 'providers',
  toasts: [],
  dialog: null,
  menu: null,
  palette: null,
});

// ---------- remembering the layout ----------
function layoutToSave(state: UiState): SavedLayout {
  return {
    sideW: state.sidebarWidth,
    rightW: state.rightPanelWidth,
    dockH: state.dockHeight,
    side: state.showSidebar,
    right: state.showRightPanel,
    dock: state.showDock,
    openP: state.expandedProjects,
  };
}
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let lastSaved = '';
ui.subscribe(() => {
  const layout = JSON.stringify(layoutToSave(ui.get()));
  if (layout === lastSaved) return;
  lastSaved = layout;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, layout);
    } catch {
      /* private window */
    }
  }, SAVE_DELAY_MS);
});

// ---------- panels ----------
export const isSidebarOpen = (state: UiState): boolean =>
  state.isNarrow ? state.showSidebarWhenNarrow : state.showSidebar;
export const isRightPanelOpen = (state: UiState): boolean =>
  state.isNarrow ? state.showRightPanelWhenNarrow : state.showRightPanel;

export const mainWidth = (state: UiState) =>
  state.windowWidth - (state.showSidebar && !state.isNarrow ? state.sidebarWidth : 0);
export const isPanelBeside = (state: UiState) =>
  !state.isNarrow || (state.view === 'replay' && state.windowWidth >= 768);

/** Leave room for the stage controls without overwriting a wider saved panel. */
export function maxPanelWidth(state: UiState): number {
  const { min, max } = PANEL_LIMITS.rightPanelWidth;
  return isPanelBeside(state) ? Math.min(max, Math.max(min, mainWidth(state) - 460)) : max;
}
export const panelWidth = (state: UiState) => Math.min(state.rightPanelWidth, maxPanelWidth(state));

export const isDockOpen = (state: UiState) =>
  state.showDock || (!!state.sessionId && state.autoDockSession === state.sessionId && !state.showAllTesters);
export function toggleDock() {
  ui.set((state) => {
    const showDock = !isDockOpen(state);
    const dismissedDocks = new Set(state.dismissedDocks);
    if (!showDock && state.sessionId) dismissedDocks.add(state.sessionId);
    return { showDock, autoDockSession: null, dismissedDocks };
  });
}

export const toggleSidebar = (): void =>
  ui.set((state) =>
    state.isNarrow ? { showSidebarWhenNarrow: !state.showSidebarWhenNarrow } : { showSidebar: !state.showSidebar },
  );

/** Replay and Map show their inspector whenever there is room, so there the key only acts in a narrow window. */
export const toggleRightPanel = (): void =>
  ui.set((state) => {
    if (state.isNarrow) return { showRightPanelWhenNarrow: !state.showRightPanelWhenNarrow };
    return state.view === 'live' ? { showRightPanel: !state.showRightPanel } : {};
  });

export const resetPanels = (): void =>
  ui.set({
    ...DEFAULT_PANELS,
    autoDockSession: null,
    dismissedDocks: new Set<string>(),
    showSidebarWhenNarrow: true,
    showRightPanelWhenNarrow: true,
  });

export const setWindowWidth = (windowWidth: number): void =>
  ui.set((state) => {
    const isNarrow = windowWidth < NARROW_WINDOW_WIDTH;
    if (isNarrow === state.isNarrow) return { windowWidth };
    return { windowWidth, isNarrow, showSidebarWhenNarrow: false, showRightPanelWhenNarrow: false };
  });

// ---------- toasts ----------
let nextToastId = 1;
export function showToast(
  text: string,
  action?: Toast['action'],
  color = 'var(--live)',
  kind: ToastKind = 'answer',
): void {
  const toast: Toast = { id: nextToastId++, text, color, kind, ...(action ? { action } : {}) };
  ui.set((state) => ({ toasts: pushToast(state.toasts, toast) }));
}

export const dismissToast = (id: number): void =>
  ui.set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
