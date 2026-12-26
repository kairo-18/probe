export type ViewId = 'live' | 'replay' | 'findings' | 'map' | 'new' | 'settings';
export type Action =
  | 'palette' | 'escape' | 'live' | 'replay' | 'findings' | 'map' | 'new' | 'settings' | 'sidebar' | 'dock' | 'panel' | 'grid' | 'pauseAll' | 'nextTester'
  | 'play' | 'prevStep' | 'nextStep' | 'nextBug' | 'nextFinding' | 'prevFinding' | 'accept' | 'dismiss' | 'send' | 'export' | 'watch' | 'launch'
  | 'panLeft' | 'panRight' | 'panUp' | 'panDown' | 'zoomIn' | 'zoomOut' | 'zoomFit';

interface Binding { action: Action; keys: string[]; views?: ViewId[]; mod?: boolean }
export const BINDINGS: Binding[] = [
  { action: 'palette', keys: ['k'], mod: true },
  { action: 'launch', keys: ['enter'], mod: true, views: ['new'] },
  { action: 'escape', keys: ['escape'] },
  { action: 'live', keys: ['1'] }, { action: 'replay', keys: ['2'] }, { action: 'findings', keys: ['3'] }, { action: 'map', keys: ['4'] },
  { action: 'new', keys: ['n'] }, { action: 'settings', keys: [','] }, { action: 'sidebar', keys: ['['] },
  { action: 'dock', keys: [']'], views: ['live'] }, { action: 'panel', keys: ['\\'], views: ['live', 'replay', 'map'] },
  { action: 'grid', keys: ['g'], views: ['live'] }, { action: 'pauseAll', keys: [' '], views: ['live'] }, { action: 'nextTester', keys: ['t'], views: ['live', 'replay'] },
  { action: 'play', keys: [' '], views: ['replay'] }, { action: 'prevStep', keys: ['arrowleft'], views: ['replay'] }, { action: 'nextStep', keys: ['arrowright'], views: ['replay'] }, { action: 'nextBug', keys: ['b'], views: ['replay'] },
  { action: 'nextFinding', keys: ['j', 'arrowdown'], views: ['findings'] }, { action: 'prevFinding', keys: ['k', 'arrowup'], views: ['findings'] },
  { action: 'accept', keys: ['a'], views: ['findings'] }, { action: 'dismiss', keys: ['d'], views: ['findings'] }, { action: 'send', keys: ['s'], views: ['findings'] }, { action: 'export', keys: ['e'], views: ['findings'] }, { action: 'watch', keys: ['r'], views: ['findings'] },
  { action: 'panLeft', keys: ['arrowleft'], views: ['map'] }, { action: 'panRight', keys: ['arrowright'], views: ['map'] }, { action: 'panUp', keys: ['arrowup'], views: ['map'] }, { action: 'panDown', keys: ['arrowdown'], views: ['map'] },
  { action: 'zoomIn', keys: ['+', '='], views: ['map'] }, { action: 'zoomOut', keys: ['-'], views: ['map'] }, { action: 'zoomFit', keys: ['0'], views: ['map'] },
];

export interface KeyInfo { key: string; meta: boolean; ctrl: boolean; alt: boolean }
/** What has focus: 'text' swallows plain keys, 'button' keeps Space, 'range' keeps the arrows. */
export type Focus = 'text' | 'button' | 'range' | 'other';
export function match(e: KeyInfo, view: ViewId, focus: Focus, overlay: boolean): Action | null {
  const key = e.key.toLowerCase(), mod = e.meta || e.ctrl;
  for (const b of BINDINGS) {
    if (!b.keys.includes(key) || !!b.mod !== mod || e.alt || (b.views && !b.views.includes(view))) continue;
    if (b.action === 'escape') return 'escape';
    if (b.mod) return overlay && b.action === 'launch' ? null : b.action;
    if (overlay || focus === 'text') return null;
    if (focus === 'button' && key === ' ') return null;
    if (focus === 'range' && key.startsWith('arrow')) return null;
    return b.action;
  }
  return null;
}

/** The list in Settings. `mod` is "⌘" or "Ctrl ". */
export const HELP: Array<{ name: string; where: string; keys: (mod: string) => string; actions: Action[] }> = [
  { name: 'Search or run a command', where: 'Anywhere', keys: (m) => m + 'K', actions: ['palette'] },
  { name: 'Live, Replay, Findings, Map', where: 'Anywhere', keys: () => '1 2 3 4', actions: ['live', 'replay', 'findings', 'map'] },
  { name: 'New session', where: 'Anywhere', keys: () => 'N', actions: ['new'] },
  { name: 'Settings', where: 'Anywhere', keys: () => ',', actions: ['settings'] },
  { name: 'Show or hide the sidebar', where: 'Anywhere', keys: () => '[', actions: ['sidebar'] },
  { name: 'Close, or return to live', where: 'Anywhere', keys: () => 'Esc', actions: ['escape'] },
  { name: 'Pause or resume all testers', where: 'Live', keys: () => 'Space', actions: ['pauseAll'] },
  { name: 'Next tester', where: 'Live, Replay', keys: () => 'T', actions: ['nextTester'] },
  { name: 'Show all testers', where: 'Live', keys: () => 'G', actions: ['grid'] },
  { name: 'Console and network panel', where: 'Live', keys: () => ']', actions: ['dock'] },
  { name: 'Timeline panel', where: 'Live', keys: () => '\\', actions: ['panel'] },
  { name: 'Play or pause', where: 'Replay', keys: () => 'Space', actions: ['play'] },
  { name: 'Previous or next step', where: 'Replay', keys: () => '← →', actions: ['prevStep', 'nextStep'] },
  { name: 'Next bug', where: 'Replay', keys: () => 'B', actions: ['nextBug'] },
  { name: 'Next or previous bug', where: 'Findings', keys: () => 'J K', actions: ['nextFinding', 'prevFinding'] },
  { name: 'Accept, dismiss', where: 'Findings', keys: () => 'A D', actions: ['accept', 'dismiss'] },
  { name: 'Send to agent, export', where: 'Findings', keys: () => 'S E', actions: ['send', 'export'] },
  { name: 'Replay the bug', where: 'Findings', keys: () => 'R', actions: ['watch'] },
  { name: 'Move around the map', where: 'Map', keys: () => '← ↑ ↓ →', actions: ['panLeft', 'panRight', 'panUp', 'panDown'] },
  { name: 'Zoom, fit the map', where: 'Map', keys: () => '+ − 0', actions: ['zoomIn', 'zoomOut', 'zoomFit'] },
  { name: 'Launch session', where: 'New session', keys: (m) => m + '↵', actions: ['launch'] },
];
