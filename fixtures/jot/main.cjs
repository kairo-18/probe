// Jot: a small notes app, the second desktop app that Probe is tested with. See bugs.json for what is wrong in it.
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const file = () => path.join(app.getPath('userData'), 'notes.json');
const read = () => {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    return { notes: [], sort: 'newest', size: 14 };
  }
};
const save = (state) => fs.writeFileSync(file(), JSON.stringify(state));
const webPreferences = { preload: path.join(__dirname, 'preload.cjs') };

let main;
let preferences;
function openMain() {
  main = new BrowserWindow({ width: 760, height: 520, title: 'Jot', webPreferences });
  void main.loadFile('index.html');
  main.on('closed', () => (main = null));
}
function openPreferences() {
  if (preferences) return preferences.focus();
  preferences = new BrowserWindow({ width: 360, height: 260, parent: main, title: 'Preferences', webPreferences });
  void preferences.loadFile('preferences.html');
  preferences.on('closed', () => (preferences = null));
}

ipcMain.handle('read', read);
ipcMain.handle('add', (_event, text) => {
  const state = read();
  state.notes.push({ id: Date.now(), text, done: false });
  save(state);
  return state;
});
ipcMain.handle('toggle', (_event, id) => {
  const state = read();
  for (const note of state.notes) if (note.id === id) note.done = !note.done;
  save(state);
  return state;
});
ipcMain.handle('preferences', openPreferences);
ipcMain.handle('set', (_event, patch) => {
  // J2: the sort order is applied but never saved.
  const state = { ...read(), ...patch };
  save('sort' in patch ? { ...state, sort: read().sort } : state);
  main?.webContents.send('state', state);
});
ipcMain.handle('close-preferences', () => preferences?.close());
ipcMain.handle('export', async () => {
  const { canceled, filePath } = await dialog.showSaveDialog(main, { title: 'Export notes' });
  if (canceled) return 'Export cancelled.';
  fs.writeFileSync(filePath, JSON.stringify(read().notes));
  return 'Exported.';
});
ipcMain.handle('help', () => shell.openExternal('https://example.com/jot-help'));

app.setAsDefaultProtocolClient('jot');
void app.whenReady().then(openMain);
app.on('activate', () => main ?? openMain());
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
