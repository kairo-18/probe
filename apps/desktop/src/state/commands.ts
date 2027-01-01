import type { Finding, MapNode, Project, SessionSummary } from '@probe/contract';
import { isAndroidSession, isAndroidUrl } from '../lib/android.ts';
import type { Command } from '../lib/commands.ts';
import { bySeverity, isActive } from '../lib/select.ts';
import { exportAll, sendAllToAgent } from './finding-dialogs.ts';
import { openFinding, openProject, selectSession, showView } from './navigation.ts';
import { prepareRetry } from './new-session.ts';
import { switchTheme } from './settings.ts';
import { askToStop, togglePauseAll } from './testers.ts';
import { ui } from './ui.ts';

interface CommandSources {
  session: SessionSummary | undefined;
  /** Of the current session. */
  findings: readonly Finding[];
  pages: readonly MapNode[];
  sessions: readonly SessionSummary[];
  projects: readonly Project[];
}

/** Everything the palette offers, in the order it is listed. */
export function listCommands({ session, findings, pages, sessions, projects }: CommandSources): Command[] {
  return [
    { id: 'new', name: 'New session', shortcut: 'N', run: () => showView('new') },
    ...(session ? sessionCommands(session) : []),
    { id: 'theme', name: 'Switch between dark and light', run: switchTheme },
    { id: 'settings', name: 'Settings', shortcut: ',', run: () => showView('settings') },
    { id: 'keys', name: 'Help: keyboard shortcuts', run: () => showView('settings', { settingsTab: 'shortcuts' }) },
    ...bySeverity(findings).map(({ id, title, sessionId }) => ({
      id,
      name: 'Bug: ' + title,
      run: () => void openFinding(id, sessionId),
    })),
    ...(session && isAndroidSession(session) ? [] : pages).map(({ id, name, path }) => ({
      id: 'page-' + id,
      name: `Page: ${name} ${path}`,
      run: () => showView('map', { selectedNodeId: id, showRightPanelWhenNarrow: true }),
    })),
    ...sessions.map(({ id, name }) => ({ id, name: 'Session: ' + name, run: () => selectSession(id, 'live') })),
    ...projects.flatMap(projectCommands),
  ];
}

function sessionCommands(session: SessionSummary): Command[] {
  const { id } = session;
  const isInProgress = isActive(session);
  const isWeb = !isAndroidSession(session);
  return [
    { id: 'live', name: 'Go to Live', shortcut: '1', run: () => showView('live') },
    { id: 'replay', name: 'Go to Replay', shortcut: '2', run: () => showView('replay') },
    { id: 'findings', name: 'Go to Findings', shortcut: '3', run: () => showView('findings') },
    ...(isWeb ? [{ id: 'map', name: 'Go to Map', shortcut: '4', run: () => showView('map') }] : []),
    ...(isInProgress
      ? [
          { id: 'pause', name: 'Pause or resume all testers', shortcut: 'Space', run: togglePauseAll },
          { id: 'stop', name: 'Stop all testers', run: () => askToStop() },
        ]
      : []),
    ...(isWeb
      ? [
          {
            id: 'grid',
            name: 'Show all testers side by side',
            shortcut: 'G',
            run: () => showView('live', { showAllTesters: true }),
          },
        ]
      : []),
    ...(isWeb ? [{ id: 'send-all', name: 'Send all bugs to agent', run: sendAllToAgent }] : []),
    { id: 'export', name: 'Export all bugs', run: exportAll },
    { id: 'rerun', name: 'Set up rerun of this session', run: () => prepareRetry(session) },
    { id: 'rename', name: 'Rename this session', run: () => ui.set({ dialog: { mode: 'rename', id } }) },
    ...(isInProgress
      ? []
      : [{ id: 'delete', name: 'Delete this session', run: () => ui.set({ dialog: { mode: 'delete', id } }) }]),
  ];
}

const projectCommands = ({ id, name, url }: Project): Command[] => [
  { id: 'bugs-' + id, name: 'All bugs in ' + name, run: () => openProject(id, 'bugs') },
  ...(isAndroidUrl(url)
    ? []
    : [{ id: 'checks-' + id, name: 'Regression checks in ' + name, run: () => openProject(id, 'checks') }]),
  { id: 'edit-' + id, name: 'Edit project ' + name, run: () => ui.set({ dialog: { mode: 'project', id } }) },
];
