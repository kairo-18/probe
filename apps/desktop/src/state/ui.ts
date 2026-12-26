import type { Severity } from '@probe/contract';
import type { Filter } from '../lib/select.ts';
import type { ViewId } from '../lib/shortcuts.ts';
import type { View } from '../lib/mapview.ts';
import { pushToast, type Toast } from '../lib/toasts.ts';
import { createStore } from './store.ts';

export type Dialog =
  | { mode: 'agent'; ids: string[]; pick: string; text: string | null }
  | { mode: 'export'; ids: string[]; pick: string; text: string | null }
  | { mode: 'project'; id: string }
  | { mode: 'delete'; id: string };
export type SettingsTab = 'prov' | 'cli' | 'test' | 'store' | 'look' | 'keys';

const PANELS = { sideW: 248, rightW: 344, dockH: 178, side: true, right: true, dock: true };
export type SizeKey = 'sideW' | 'rightW' | 'dockH';
export const LIMITS: Record<SizeKey, { min: number; max: number }> = { sideW: { min: 200, max: 380 }, rightW: { min: 280, max: 520 }, dockH: { min: 90, max: 420 } };

const KEY = 'probe.ui';
function saved(): Partial<typeof PANELS> & { openP?: Record<string, boolean> } {
  if (new URLSearchParams(location.search).has('fresh')) return {};
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as object; } catch { return {}; }
}
const start = saved();
const clamp = (k: SizeKey) => { const v = Number(start[k]); return Number.isFinite(v) && v ? Math.max(LIMITS[k].min, Math.min(LIMITS[k].max, v)) : PANELS[k]; };

export interface UiState {
  view: ViewId;
  /** What the user chose for wide windows. Below 900 px the narrow pair applies instead and starts closed. */
  side: boolean; right: boolean; dock: boolean;
  narrow: boolean; narrowSide: boolean; narrowRight: boolean; width: number;
  sideW: number; rightW: number; dockH: number;
  openP: Record<string, boolean>;
  sid: string | null; ti: number;
  pin: number | null; grid: boolean; dockTab: 'con' | 'net'; tl: 'all' | 'act' | 'obs'; steer: string;
  insp: 'shot' | 'call' | 'con' | 'net';
  ff: Filter; fsel: string | null;
  node: string | null; journey: string; hide: Record<string, boolean>; mapView: View | null;
  tab: SettingsTab;
  toasts: Toast[]; dlg: Dialog | null; pal: { q: string; i: number } | null;
}
export const ui = createStore<UiState>({
  view: 'live', side: start.side ?? true, right: start.right ?? true, dock: start.dock ?? true, narrow: false, narrowSide: false, narrowRight: false, width: 1440,
  sideW: clamp('sideW'), rightW: clamp('rightW'), dockH: clamp('dockH'), openP: start.openP ?? {},
  sid: null, ti: 0, pin: null, grid: false, dockTab: 'con', tl: 'all', steer: '', insp: 'shot', ff: 'open', fsel: null,
  node: null, journey: '', hide: {}, mapView: null, tab: 'prov', toasts: [], dlg: null, pal: null,
});

let timer: ReturnType<typeof setTimeout> | undefined;
let was = '';
ui.subscribe(() => {
  const { sideW, rightW, dockH, side, right, dock, openP } = ui.get();
  const now = JSON.stringify({ sideW, rightW, dockH, side, right, dock, openP });
  if (now === was) return;
  was = now;
  clearTimeout(timer);
  timer = setTimeout(() => { try { localStorage.setItem(KEY, now); } catch { /* private window */ } }, 200);
});

export const sideOpen = (s: UiState): boolean => (s.narrow ? s.narrowSide : s.side);
export const rightOpen = (s: UiState): boolean => (s.narrow ? s.narrowRight : s.right);
export const toggleSide = (): void => ui.set((s) => (s.narrow ? { narrowSide: !s.narrowSide } : { side: !s.side }));
/** Replay and Map show their inspector whenever there is room, so there the key only acts in a narrow window. */
export const toggleRight = (): void => ui.set((s) => (s.narrow ? { narrowRight: !s.narrowRight } : s.view === 'live' ? { right: !s.right } : {}));
export const resetPanels = (): void => ui.set({ ...PANELS, narrowSide: true, narrowRight: true });
export const setWidth = (width: number): void => ui.set((s) => { const narrow = width < 900; return narrow === s.narrow ? { width } : { width, narrow, narrowSide: false, narrowRight: false }; });

let nextId = 1;
export function toast(text: string, action?: Toast['action'], color = 'var(--live)', bug = false): void {
  ui.set((s) => ({ toasts: pushToast(s.toasts, { id: nextId++, text, color, bug, ...(action ? { action } : {}) }) }));
}
export const dropToast = (id: number): void => ui.set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
export type { Severity };
