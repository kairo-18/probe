import { contextBridge, ipcRenderer } from 'electron';

/** Returns a function that subscribes to messages on a channel and returns an unsubscribe callback. */
const listenOn =
  <T>(channel: string) =>
  (listener: (value: T) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: T) => listener(value);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  };

// Typed as ProbeBridge in src/bridge.ts.
contextBridge.exposeInMainWorld('probe', {
  platform: process.platform,
  engine: () => ipcRenderer.invoke('engine'),
  onEngine: listenOn('engine'),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  chooseApp: () => ipcRenderer.invoke('choose-app'),
  chooseFile: () => ipcRenderer.invoke('choose-file'),
  chooseApk: () => ipcRenderer.invoke('choose-apk'),
  copy: (text: string) => ipcRenderer.invoke('copy', text),
  reveal: (path: string) => ipcRenderer.invoke('reveal', path),
  notify: (notification: { title: string; body: string; findingId?: string; sessionId?: string }) =>
    ipcRenderer.send('notify', notification),
  onOpenFinding: listenOn('open-finding'),
  onOpenSession: listenOn('open-session'),
  onDeepLink: listenOn('deep-link'),
  update: () => ipcRenderer.invoke('update'),
  onUpdate: listenOn('update'),
  onShowUpdates: listenOn('show-updates'),
  checkForUpdate: () => ipcRenderer.send('check-for-update'),
  restartToUpdate: () => ipcRenderer.send('restart-to-update'),
});
