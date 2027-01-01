import { app, autoUpdater as squirrel } from 'electron';
import { autoUpdater } from 'electron-updater';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AppUpdate } from '../src/bridge.ts';

const FIRST_CHECK_DELAY_MS = 15_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/**
 * Finds, downloads and installs new versions of Probe from GitHub Releases.
 * macOS only replaces the app when the new version is signed by the same developer as the running one.
 */
export class AppUpdater {
  state: AppUpdate = {
    version: app.getVersion(),
    status: canUpdate() ? 'idle' : 'unsupported',
    newVersion: null,
    percent: 0,
    hasChecked: false,
    problem: '',
  };
  private isRestarting = false;
  private readonly onChange: (state: AppUpdate) => void;
  private readonly stopEngine: () => Promise<void>;

  constructor(onChange: (state: AppUpdate) => void, stopEngine: () => Promise<void>) {
    this.onChange = onChange;
    this.stopEngine = stopEngine;
  }

  /** Looks for a new version shortly after the start, and again every few hours. */
  start(): void {
    if (this.state.status === 'unsupported') return;
    this.followProgress();
    setTimeout(() => this.check(), FIRST_CHECK_DELAY_MS);
    setInterval(() => this.check(), CHECK_INTERVAL_MS);
  }

  /** A version that is found is downloaded at once. It is installed on restart, or when the user quits. */
  check(): void {
    if (this.state.status !== 'idle' && this.state.status !== 'failed') return;
    this.change({ status: 'checking', problem: '' });
    autoUpdater
      .checkForUpdates()
      .then((result) => result?.downloadPromise)
      .catch(() => {}); // arrives as an 'error' event too
  }

  /** The engine saves everything first: macOS does not wait for it once the installation has started. */
  async restart(): Promise<void> {
    if (this.state.status !== 'ready' || this.isRestarting) return;
    this.isRestarting = true;
    await this.stopEngine();
    autoUpdater.quitAndInstall();
  }

  private followProgress(): void {
    autoUpdater.requestHeaders = { 'x-user-staging-id': '' }; // otherwise an ID that is unique to this computer
    autoUpdater.on('update-not-available', () => this.change({ status: 'idle', hasChecked: true }));
    autoUpdater.on('update-available', ({ version }) =>
      this.change({ status: 'downloading', newVersion: version, percent: 0, hasChecked: true }),
    );
    autoUpdater.on('download-progress', ({ percent }) => this.showPercent(Math.floor(percent)));
    // On macOS, wait for Squirrel so the signature is checked; on Windows, electron-updater verifies the SHA-512 hash.
    if (process.platform === 'darwin') squirrel.on('update-downloaded', () => this.change({ status: 'ready' }));
    else autoUpdater.on('update-downloaded', () => this.change({ status: 'ready' }));
    autoUpdater.on('error', (error) => this.fail(error));
  }

  private showPercent(percent: number): void {
    if (percent !== this.state.percent) this.change({ percent });
  }

  private fail(error: Error): void {
    console.error('Update failed:', error);
    if (this.isRestarting) return reopenApp();
    this.change({ status: 'failed', problem: explainFailure(error, this.state.status) });
  }

  private change(changes: Partial<AppUpdate>): void {
    this.state = { ...this.state, ...changes };
    this.onChange(this.state);
  }
}

/** electron-builder adds this file to release builds only. Local builds do not auto-update. */
const canUpdate = (): boolean =>
  (process.platform === 'darwin' || process.platform === 'win32') &&
  app.isPackaged &&
  existsSync(path.join(process.resourcesPath, 'app-update.yml'));

/** The engine has already stopped, so the running app is of no use any more. */
function reopenApp(): void {
  app.relaunch();
  app.quit();
}

function explainFailure(error: Error, failedStep: AppUpdate['status']): string {
  if (/read-only volume/i.test(error.message)) return 'Move Probe to the Applications folder and open it from there.';
  if (failedStep === 'checking') return 'Probe could not look for updates. Check your connection and try again.';
  return 'The update could not be installed. Try again, or download it from Probe’s releases on GitHub.';
}
