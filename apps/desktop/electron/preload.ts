import { contextBridge, ipcRenderer } from 'electron';

/** Returns a function that subscribes to messages on a channel. */
const listenOn =
  <T>(channel: string) =>
  (listener: (value: T) => void) => {
    ipcRenderer.on(channel, (_event, value: T) => listener(value));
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
});
