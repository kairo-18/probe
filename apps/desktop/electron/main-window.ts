import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { APP_ORIGIN } from './web-content.ts';

const DEV_URL = process.env.PROBE_DEV_URL; // Vite dev server, set by scripts/dev.mjs

/** Probe's only window. It can be closed while the app keeps running, as usual on macOS. */
export class MainWindow {
  private window: BrowserWindow | null = null;
  /** A probe:// link that arrived before the page could take it. */
  private pendingLink: string | null = null;

  get current(): BrowserWindow | null {
    return this.window;
  }

  open(): void {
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
    window.webContents.on('did-finish-load', () => this.deliverPendingLink());
    void window.loadURL(DEV_URL ?? APP_ORIGIN + '/');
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

  openLink(url: string): void {
    if (!url.startsWith('probe://')) return;
    this.focus();
    if (this.window && !this.window.webContents.isLoading()) {
      this.send('deep-link', url);
      return;
    }
    this.pendingLink = url;
    this.openIfClosed();
  }

  private deliverPendingLink(): void {
    if (!this.pendingLink) return;
    this.send('deep-link', this.pendingLink);
    this.pendingLink = null;
  }
}
