import type { Finding, SessionSummary } from '@probe/contract';
import { bySeverity } from '../lib/select.ts';
import { exportAll } from './finding-dialogs.ts';
import { openFinding, selectSession, showView } from './navigation.ts';
import { switchTheme } from './settings.ts';
import { togglePauseAll } from './testers.ts';
import { ui } from './ui.ts';

/** An entry of the command palette. */
export interface Command {
  id: string;
  name: string;
  /** Its shortcut, if it has one. */
  shortcut?: string;
  run: () => void;
}

/** Everything the palette offers, in the order it is listed. */
export function listCommands(
  session: SessionSummary | undefined,
  findings: readonly Finding[],
  sessions: readonly SessionSummary[],
): Command[] {
  return [
    { id: 'new', name: 'New session', shortcut: 'N', run: () => showView('new') },
    ...(session ? SESSION_COMMANDS : []),
    { id: 'theme', name: 'Switch between dark and light', run: switchTheme },
    { id: 'settings', name: 'Settings', shortcut: ',', run: () => showView('settings') },
    { id: 'keys', name: 'Keyboard shortcuts', run: () => showView('settings', { settingsTab: 'shortcuts' }) },
    ...bySeverity(findings).map(({ id, title, sessionId }) => ({
      id,
      name: 'Bug: ' + title,
      run: () => void openFinding(id, sessionId),
    })),
    ...sessions.map(({ id, name }) => ({ id, name: 'Session: ' + name, run: () => selectSession(id, 'live') })),
    ...(session ? manageCommands(session) : []),
  ];
}

const SESSION_COMMANDS: Command[] = [
  { id: 'live', name: 'Go to Live', shortcut: '1', run: () => showView('live') },
  { id: 'replay', name: 'Go to Replay', shortcut: '2', run: () => showView('replay') },
  { id: 'findings', name: 'Go to Findings', shortcut: '3', run: () => showView('findings') },
  { id: 'map', name: 'Go to Map', shortcut: '4', run: () => showView('map') },
  { id: 'pause', name: 'Pause or resume all testers', shortcut: 'Space', run: togglePauseAll },
  {
    id: 'grid',
    name: 'Show all testers side by side',
    shortcut: 'G',
    run: () => showView('live', { showAllTesters: true }),
  },
  { id: 'export', name: 'Export all bugs', run: exportAll },
];
const manageCommands = ({ id, projectId, projectName }: SessionSummary): Command[] => [
  {
    id: 'edit',
    name: 'Edit project ' + projectName,
    run: () => ui.set({ dialog: { mode: 'project', id: projectId } }),
  },
  { id: 'delete', name: 'Delete this session', run: () => ui.set({ dialog: { mode: 'delete', id } }) },
];
