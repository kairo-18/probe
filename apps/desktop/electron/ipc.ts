import {
  clipboard,
  dialog,
  ipcMain,
  Notification,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
} from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { matchesOrigin } from './app-origin.ts';
import type { AppUpdater } from './app-updater.ts';
import type { EngineProcess } from './engine-process.ts';
import type { MainWindow } from './main-window.ts';

interface NotificationRequest {
  title?: unknown;
  body?: unknown;
  findingId?: unknown;
  sessionId?: unknown;
}

/** Answers what preload.ts exposes to the page. The page is not trusted: every sender and argument is checked. */
export function registerIpcHandlers(engine: EngineProcess, mainWindow: MainWindow, updater: AppUpdater): void {
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      assertTrustedSender(event, mainWindow);
      return run(...args);
    });
  };
  handle('engine', () => engine.address);
  handle('choose-folder', () => choosePath(mainWindow, { properties: ['openDirectory', 'createDirectory'] }));
  handle('choose-file', () => choosePath(mainWindow, { properties: ['openFile', 'showHiddenFiles'] }));
  handle('choose-app', () => choosePath(mainWindow, { properties: ['openDirectory', 'openFile'] }));
  handle('choose-apk', () => chooseApk(mainWindow));
  handle('copy', (text: unknown) => (typeof text === 'string' ? clipboard.writeText(text) : undefined));
  handle('reveal', (target: unknown) => {
    if (typeof target === 'string' && isLocalAbsolutePath(target) && existsSync(target)) shell.showItemInFolder(target);
  });
  ipcMain.on('notify', (event, request: NotificationRequest) => {
    if (isTrustedSender(event, mainWindow)) showNotification(mainWindow, request);
  });
  handle('update', () => updater.state);
  ipcMain.on('check-for-update', (event) => {
    if (isTrustedSender(event, mainWindow)) updater.check();
  });
  ipcMain.on('restart-to-update', (event) => {
    if (isTrustedSender(event, mainWindow)) void updater.restart();
  });
}

function assertTrustedSender(event: IpcMainInvokeEvent, mainWindow: MainWindow): void {
  if (!isTrustedSender(event, mainWindow)) throw Error('Untrusted IPC sender');
}

function isTrustedSender(event: IpcMainInvokeEvent | IpcMainEvent, mainWindow: MainWindow): boolean {
  const contents = mainWindow.current?.webContents;
  if (!contents || event.sender !== contents) return false;
  const senderUrl = event.senderFrame?.url;
  if (!senderUrl) return false;
  const parsed = URL.parse(senderUrl);
  return !!parsed && matchesOrigin(parsed, mainWindow.allowedOrigin);
}

function isLocalAbsolutePath(target: string): boolean {
  return path.isAbsolute(target) && !target.startsWith('\\\\') && !target.startsWith('//');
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
  return file && /\.apk$/i.test(file) ? file : null;
}

function showNotification(mainWindow: MainWindow, request: NotificationRequest): void {
  const isToastVisible = mainWindow.current?.isFocused();
  if (isToastVisible || !Notification.isSupported()) return;
  const notification = new Notification({
    title: textOr(request?.title, 'Probe'),
    body: textOr(request?.body, ''),
  });
  notification.on('click', () => {
    const findingId = textOr(request?.findingId, '');
    const sessionId = textOr(request?.sessionId, '');
    if (findingId) mainWindow.openAndSend('open-finding', findingId);
    else if (sessionId) mainWindow.openAndSend('open-session', sessionId);
    else {
      mainWindow.openIfClosed();
      mainWindow.focus();
    }
  });
  notification.show();
}

const textOr = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);
