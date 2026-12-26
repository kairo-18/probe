// Desktop shell: one window, the engine as a child process, and native dialogs. No product logic.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, Notification, protocol, shell, utilityProcess, type UtilityProcess } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

type Engine = { url: string; token: string };

const ORIGIN = 'probe-app://app';
const DEV_URL = process.env.PROBE_DEV_URL; // Vite dev server, set by scripts/dev.mjs
const WEB_ROOT = path.join(__dirname, '../dist');

let win: BrowserWindow | null = null;
let child: UtilityProcess | null = null;
let engine: Promise<Engine>;
let quitting = false;
let lastStart = 0;
let pendingLink: string | null = null;

protocol.registerSchemesAsPrivileged([{ scheme: 'probe-app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

/** Apps opened from Finder get a minimal PATH, so harness binaries would not be found. */
function loginPath(): Promise<string> {
  const current = process.env.PATH ?? '';
  if (process.platform === 'win32') return Promise.resolve(current);
  return new Promise((resolve) => {
    execFile(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf "<<%s>>" "$PATH"'], { timeout: 5000 }, (_err, stdout) => {
      const found = /<<(.*)>>/s.exec(stdout ?? '')?.[1];
      resolve(found ? [...new Set([...found.split(':'), ...current.split(':')])].join(':') : current);
    });
  });
}

function startEngine(env: NodeJS.ProcessEnv): Promise<Engine> {
  lastStart = Date.now();
  return new Promise((resolve, reject) => {
    const proc = utilityProcess.fork(path.join(__dirname, 'engine.mjs'), [], { env, stdio: 'inherit', serviceName: 'Probe engine' });
    child = proc;
    const timer = setTimeout(() => reject(new Error('The Probe engine did not start in 20 seconds.')), 20_000);
    proc.on('message', (m: { type?: string; url?: string; token?: string }) => {
      if (m?.type !== 'ready' || !m.url || !m.token) return;
      clearTimeout(timer);
      resolve({ url: m.url, token: m.token });
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The Probe engine stopped (code ${code}).`));
      if (quitting || child !== proc) return;
      child = null;
      if (Date.now() - lastStart < 10_000) return; // crashed on start: do not loop
      engine = startEngine(env);
      engine.then((e) => win?.webContents.send('engine', e), () => {});
    });
  });
}

function stopEngine(): Promise<void> {
  const proc = child;
  if (!proc) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { proc.kill(); resolve(); }, 5000);
    proc.once('exit', () => { clearTimeout(timer); resolve(); });
    proc.postMessage({ type: 'shutdown' });
  });
}

function serveWeb(): void {
  protocol.handle('probe-app', async (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname);
    const file = path.join(WEB_ROOT, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(WEB_ROOT + path.sep) || !existsSync(file)) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(res.headers);
    headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: http://127.0.0.1:*; connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-src 'none'");
    return new Response(res.body, { status: res.status, headers });
  });
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 820, minHeight: 560, show: false,
    title: 'Probe', backgroundColor: '#18191B',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 15 },
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('did-finish-load', () => { if (pendingLink) { win?.webContents.send('deep-link', pendingLink); pendingLink = null; } });
  void win.loadURL(DEV_URL ?? ORIGIN + '/');
}

function openLink(url: string): void {
  if (!url.startsWith('probe://')) return;
  if (!win) { pendingLink = url; if (app.isReady()) createWindow(); return; }
  win.show(); win.focus();
  if (win.webContents.isLoading()) pendingLink = url; else win.webContents.send('deep-link', url);
}

function registerIpc(): void {
  const pick = async (kind: 'openDirectory' | 'openFile') => {
    const options = { properties: kind === 'openDirectory' ? [kind, 'createDirectory' as const] : [kind, 'showHiddenFiles' as const] };
    const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return r.filePaths[0] ?? null;
  };
  ipcMain.handle('engine', () => engine);
  ipcMain.handle('choose-folder', () => pick('openDirectory'));
  ipcMain.handle('choose-file', () => pick('openFile'));
  ipcMain.handle('copy', (_e, text: unknown) => clipboard.writeText(String(text)));
  ipcMain.handle('reveal', (_e, target: unknown) => {
    if (typeof target === 'string' && path.isAbsolute(target)) shell.showItemInFolder(target);
  });
  const text = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
  ipcMain.on('notify', (_e, n: { title?: unknown; body?: unknown; findingId?: unknown }) => {
    if (win?.isFocused() || !Notification.isSupported()) return; // the toast is already visible
    const note = new Notification({ title: text(n?.title, 'Probe'), body: text(n?.body) });
    note.on('click', () => { win?.show(); win?.focus(); const id = text(n?.findingId); if (id) win?.webContents.send('open-finding', id); });
    note.show();
  });
}

function setMenu(): void {
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'reload' as const }, { role: 'toggleDevTools' as const }])] },
    { role: 'windowMenu' },
  ]));
}

app.setAsDefaultProtocolClient('probe');
app.on('open-url', (e, url) => { e.preventDefault(); openLink(url); });
app.on('second-instance', (_e, argv) => { const l = argv.find((a) => a.startsWith('probe://')); if (l) openLink(l); else { win?.show(); win?.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!win && app.isReady()) createWindow(); });
app.on('before-quit', (e) => {
  if (quitting) return;
  e.preventDefault();
  quitting = true;
  void stopEngine().finally(() => app.quit());
});

void app.whenReady().then(async () => {
  engine = loginPath().then((PATH) => startEngine({ ...process.env, PATH, PROBE_CLI: path.join(__dirname, 'cli.mjs'), PROBE_NODE: process.execPath }));
  engine.catch(() => {}); // surfaced to the renderer through the 'engine' call
  serveWeb();
  registerIpc();
  setMenu();
  createWindow();
});
