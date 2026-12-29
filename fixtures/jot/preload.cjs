const { contextBridge, ipcRenderer } = require('electron');
const call = (name) => (value) => ipcRenderer.invoke(name, value);
contextBridge.exposeInMainWorld('jot', {
  read: call('read'), add: call('add'), toggle: call('toggle'), set: call('set'), export: call('export'), help: call('help'),
  preferences: call('preferences'), closePreferences: call('close-preferences'),
  onState: (listener) => ipcRenderer.on('state', (_event, state) => listener(state)),
});
