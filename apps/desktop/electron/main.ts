// Desktop shell: one window, the engine as a child process, and native dialogs. No product logic.
import { app } from 'electron';
import { EngineProcess } from './engine-process.ts';
import { registerIpcHandlers } from './ipc.ts';
import { MainWindow } from './main-window.ts';
import { setApplicationMenu } from './menu.ts';
import { registerAppScheme, serveWebContent } from './web-content.ts';

const mainWindow = new MainWindow();
let engine: EngineProcess | null = null;
let isQuitting = false;

registerAppScheme();
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAsDefaultProtocolClient('probe');

  app.on('open-url', (event, url) => {
    event.preventDefault();
    mainWindow.openLink(url);
  });
  app.on('second-instance', (_event, commandLine) => {
    const link = commandLine.find((argument) => argument.startsWith('probe://'));
    if (link) mainWindow.openLink(link);
    else mainWindow.focus();
  });
  app.on('activate', () => mainWindow.openIfClosed());
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  /** Quits again once the engine has saved everything. */
  app.on('before-quit', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    void (engine?.stop() ?? Promise.resolve()).finally(() => app.quit());
  });

  void app.whenReady().then(() => {
    engine = new EngineProcess((address) => mainWindow.send('engine', address));
    serveWebContent();
    registerIpcHandlers(engine, mainWindow);
    setApplicationMenu();
    const coldLink = process.argv.find((argument) => argument.startsWith('probe://'));
    if (coldLink) mainWindow.openLink(coldLink);
    mainWindow.openIfClosed();
  });
}
