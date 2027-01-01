import { app, BrowserWindow, session } from 'electron';
import path from 'node:path';
import { APP_ORIGIN } from './app-origin.ts';

const LOOPBACK_DEV_URL = /^http:\/\/(127\.0\.0\.1|localhost):\d+(?:\/.*)?$/;

function resolveStartUrl(): string {
  const devUrl = !app.isPackaged ? process.env.PROBE_DEV_URL : undefined;
  if (devUrl && LOOPBACK_DEV_URL.test(devUrl)) return devUrl;
  return APP_ORIGIN + '/';
}

/** Probe's only window. It can be closed while the app keeps running, as usual on macOS. */
export class MainWindow {
  private window: BrowserWindow | null = null;
  /** Messages queued while the window is closed or still loading. */
  private readonly pendingMessages: Array<{ channel: string; value: unknown }> = [];
  private permissionsHardened = false;

  get current(): BrowserWindow | null {
    return this.window;
  }

  get allowedOrigin(): string {
    const start = new URL(resolveStartUrl());
    return start.protocol === 'http:' ? start.origin : APP_ORIGIN;
  }

  open(): void {
    this.hardenSessionPermissions();
    const window = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 820,
      minHeight: 560,
      show: false,
      title: 'Probe',
      backgroundColor: '#18191B',
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      trafficLightPosition: { x: 14, y: 15 },
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    this.window = window;
    window.once('ready-to-show', () => window.show());
    window.on('closed', () => {
      this.window = null;
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('will-redirect', (event) => event.preventDefault());
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.webContents.on('did-finish-load', () => this.deliverPendingMessages());
    void window.loadURL(resolveStartUrl());
  }

  openIfClosed(): void {
    if (!this.window && app.isReady()) this.open();
  }

  focus(): void {
    this.window?.show();
    this.window?.focus();
  }

  /** Sends a message to the page. Lost when there is no window. */
  send(channel: string, value: unknown): void {
    this.window?.webContents.send(channel, value);
  }

  /** Reopens the window if closed and delivers the message once the page is ready. */
  openAndSend(channel: string, value: unknown): void {
    this.focus();
    if (this.window && !this.window.webContents.isLoading()) {
      this.send(channel, value);
      return;
    }
    this.pendingMessages.push({ channel, value });
    this.openIfClosed();
  }

  openLink(url: string): void {
    if (!url.startsWith('probe://')) return;
    this.openAndSend('deep-link', url);
  }

  private deliverPendingMessages(): void {
    for (const { channel, value } of this.pendingMessages.splice(0)) this.send(channel, value);
  }

  private hardenSessionPermissions(): void {
    if (this.permissionsHardened) return;
    this.permissionsHardened = true;
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
  }
}
