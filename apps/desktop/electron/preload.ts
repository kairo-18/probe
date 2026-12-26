import { contextBridge, ipcRenderer } from 'electron';

const on = <T,>(channel: string) => (cb: (value: T) => void) => { ipcRenderer.on(channel, (_e, value: T) => cb(value)); };

contextBridge.exposeInMainWorld('probe', {
  platform: process.platform,
  engine: () => ipcRenderer.invoke('engine'),
  onEngine: on('engine'),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  chooseFile: () => ipcRenderer.invoke('choose-file'),
  copy: (text: string) => ipcRenderer.invoke('copy', text),
  reveal: (path: string) => ipcRenderer.invoke('reveal', path),
  notify: (n: { title: string; body: string; findingId?: string }) => ipcRenderer.send('notify', n),
  onOpenFinding: on('open-finding'),
  onDeepLink: on('deep-link'),
});
