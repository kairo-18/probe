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
  ipcMain.handle('choose-folder', () => choosePath(mainWindow, { properties: ['openDirectory', 'createDirectory'] }));
  ipcMain.handle('choose-file', () => choosePath(mainWindow, { properties: ['openFile', 'showHiddenFiles'] }));
  ipcMain.handle('choose-app', () => choosePath(mainWindow, { properties: ['openDirectory', 'openFile'] }));
  ipcMain.handle('choose-apk', () => chooseApk(mainWindow));
  ipcMain.handle('copy', (_event, text: unknown) => clipboard.writeText(String(text)));
  ipcMain.handle('reveal', (_event, target: unknown) => {
    if (typeof target === 'string' && path.isAbsolute(target)) shell.showItemInFolder(target);
  });
  ipcMain.on('notify', (_event, request: NotificationRequest) => showNotification(mainWindow, request));
}

async function choosePath({ current }: MainWindow, options: OpenDialogOptions): Promise<string | null> {
  const { filePaths } = await (current ? dialog.showOpenDialog(current, options) : dialog.showOpenDialog(options));
  return filePaths[0] ?? null;
}

/** Some file dialogs let the user leave the filter, so the answer is checked too. */
async function chooseApk(mainWindow: MainWindow): Promise<string | null> {
  const file = await choosePath(mainWindow, {
    title: 'Choose a development build',
    properties: ['openFile'],
    filters: [{ name: 'Android app', extensions: ['apk'] }],
  });
  return file?.endsWith('.apk') ? file : null;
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
