// Desktop shell: one window, the engine as a child process, and native dialogs. No product logic.
import { app } from 'electron';
import { AppUpdater } from './app-updater.ts';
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
  if (app.getName() === 'ProbePreview') {
    process.env.PROBE_DATA_DIR = app.getPath('userData');
  } else {
    app.setAsDefaultProtocolClient('probe');
  }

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
    void stopEngine().finally(() => app.quit());
  });

  void app.whenReady().then(() => {
    engine = new EngineProcess((address) => mainWindow.send('engine', address));
    const updater = new AppUpdater((update) => mainWindow.send('update', update), stopEngine);
    serveWebContent();
    registerIpcHandlers(engine, mainWindow, updater);
    setApplicationMenu(() => {
      updater.check();
      mainWindow.openAndSend('show-updates', undefined);
    });
    const coldLink = process.argv.find((argument) => argument.startsWith('probe://'));
    if (coldLink) mainWindow.openLink(coldLink);
    mainWindow.openIfClosed();
    updater.start();
  });
}

async function stopEngine(): Promise<void> {
  isQuitting = true;
  await engine?.stop();
}
