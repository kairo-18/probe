import { clipboard, dialog, ipcMain, Notification, shell, type OpenDialogOptions } from 'electron';
import path from 'node:path';
import type { EngineProcess } from './engine-process.ts';
import type { MainWindow } from './main-window.ts';

interface NotificationRequest {
  title?: unknown;
  body?: unknown;
  findingId?: unknown;
  sessionId?: unknown;
}

/** Answers what preload.ts exposes to the page. The page is not trusted: every argument is checked. */
export function registerIpcHandlers(engine: EngineProcess, mainWindow: MainWindow): void {
  ipcMain.handle('engine', () => engine.address);
  ipcMain.handle('choose-folder', () => choosePath(mainWindow, ['openDirectory', 'createDirectory']));
  ipcMain.handle('choose-app', () => choosePath(mainWindow, ['openDirectory', 'openFile']));
  ipcMain.handle('choose-file', () => choosePath(mainWindow, ['openFile', 'showHiddenFiles']));
  ipcMain.handle('copy', (_event, text: unknown) => clipboard.writeText(String(text)));
  ipcMain.handle('reveal', (_event, target: unknown) => {
    if (typeof target === 'string' && path.isAbsolute(target)) shell.showItemInFolder(target);
  });
  ipcMain.on('notify', (_event, request: NotificationRequest) => showNotification(mainWindow, request));
}

async function choosePath(
  { current }: MainWindow,
  properties: OpenDialogOptions['properties'],
): Promise<string | null> {
  const { filePaths } = await (current
    ? dialog.showOpenDialog(current, { properties })
    : dialog.showOpenDialog({ properties }));
  return filePaths[0] ?? null;
}

function showNotification(mainWindow: MainWindow, request: NotificationRequest): void {
  const isToastVisible = mainWindow.current?.isFocused();
  if (isToastVisible || !Notification.isSupported()) return;
  const notification = new Notification({
    title: textOr(request?.title, 'Probe'),
    body: textOr(request?.body, ''),
  });
  notification.on('click', () => {
    mainWindow.focus();
    const findingId = textOr(request?.findingId, '');
    if (findingId) mainWindow.send('open-finding', findingId);
    const sessionId = textOr(request?.sessionId, '');
    if (sessionId) mainWindow.send('open-session', sessionId);
  });
  notification.show();
}

const textOr = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);
