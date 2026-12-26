import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Browser, chromium } from 'playwright-core';
import { createTemporaryProfile, removeTemporaryProfile } from './temporary-profile.ts';

const START_TIMEOUT_MS = 20_000;
const POLL_INTERVAL_MS = 500;
const POLL_TIMEOUT_MS = 2000;
/** Shorter than the time that the desktop app gives the engine to stop, so that the profile is removed. */
const QUIT_TIMEOUT_MS = 2000;
const LISTENING = /^DevTools listening on (ws:\/\/\S+)/;
const { PROGRAMFILES } = process.env;
const INSTALLED_CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
  '/opt/google/chrome/chrome',
  ...(PROGRAMFILES ? [join(PROGRAMFILES, 'Google/Chrome/Application/chrome.exe')] : []),
];

/**
 * A browser for the user, with a new and empty profile. Probe starts it like any other program and connects only
 * to read the result: Google refuses a sign-in in a browser that was started for automation.
 */
export class VisibleBrowser {
  /** Resolves when the browser is gone, whoever closed it. Never rejects. */
  readonly closed: Promise<void>;
  private readonly child: ChildProcess;
  /** Where this browser listens, in its own words: another program may have taken the port meanwhile. */
  private endpoint = '';

  /** Aborting the signal while the browser starts closes it again. */
  static async open(url: string, signal: AbortSignal, extraArguments: string[] = []) {
    const executable = findExecutable();
    const port = await findFreePort();
    signal.throwIfAborted();
    const profileDir = createTemporaryProfile();
    const settings = [`--user-data-dir=${profileDir}`, `--remote-debugging-port=${port}`];
    const quietStart = ['--no-first-run', '--no-default-browser-check'];
    const browser = new VisibleBrowser(
      startProcess(executable, [...settings, ...quietStart, ...extraArguments, url], profileDir),
      profileDir,
    );
    await browser.waitUntilOpen(signal);
    void browser.closeAfterLastPage();
    return browser;
  }

  private constructor(child: ChildProcess, profileDir: string) {
    this.child = child;
    // The profile holds the user's sign-in, so it must not outlive the browser or Probe.
    const cleanUpAtExit = () => {
      child.kill('SIGKILL');
      removeTemporaryProfile(profileDir);
    };
    process.once('exit', cleanUpAtExit);
    this.closed = new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.once('error', () => resolve());
    }).then(() => {
      process.off('exit', cleanUpAtExit);
      removeTemporaryProfile(profileDir);
    });
    // Reads on to the end, or a browser that logs a lot would stall.
    createInterface({ input: child.stderr! }).on('line', (line) => {
      this.endpoint ||= LISTENING.exec(line)?.[1] ?? '';
    });
  }

  /** Closing the result only disconnects: the browser stays open for the user. */
  connect(): Promise<Browser> {
    return chromium.connectOverCDP(this.endpoint);
  }

  async close() {
    const forceQuit = setTimeout(() => this.child.kill('SIGKILL'), QUIT_TIMEOUT_MS);
    this.child.kill();
    await this.closed;
    clearTimeout(forceQuit);
  }

  private async waitUntilOpen(signal: AbortSignal) {
    const deadline = Date.now() + START_TIMEOUT_MS;
    try {
      while (!(await this.countPages(signal))) {
        if (this.isGone() || Date.now() > deadline) throw Error('The browser window could not be opened.');
        await sleep(POLL_INTERVAL_MS, undefined, { signal });
      }
      signal.throwIfAborted();
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  /** On macOS the browser keeps running after its last window has closed. */
  private async closeAfterLastPage() {
    while (!this.isGone()) {
      if ((await this.countPages()) === 0) return this.close();
      await sleep(POLL_INTERVAL_MS, undefined, { ref: false });
    }
  }

  private isGone() {
    return !this.child.pid || this.child.exitCode !== null || this.child.signalCode !== null;
  }

  /** Null when the browser does not answer. Listing the pages does not connect to them. */
  private async countPages(cancelled?: AbortSignal): Promise<number | null> {
    if (!this.endpoint) return null;
    try {
      const listUrl = `http://${new URL(this.endpoint).host}/json/list`;
      const timeout = AbortSignal.timeout(POLL_TIMEOUT_MS);
      const signal = cancelled ? AbortSignal.any([cancelled, timeout]) : timeout;
      const response = await fetch(listUrl, { signal });
      const targets = (await response.json()) as { type: string }[];
      return targets.filter((target) => target.type === 'page').length;
    } catch {
      return null;
    }
  }
}

function startProcess(executable: string, processArguments: string[], profileDir: string) {
  try {
    return spawn(executable, processArguments, { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (error) {
    removeTemporaryProfile(profileDir);
    throw error;
  }
}

/** The installed Chrome looks familiar. Without it, Playwright's Chromium has to do. */
function findExecutable() {
  return INSTALLED_CHROME.find((path) => existsSync(path)) ?? chromium.executablePath();
}

/** With port 0 the browser would pick one itself, but then it also tells pages that it is automated. */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        address && typeof address === 'object' ? resolve(address.port) : reject(Error('No free port.')),
      );
    });
  });
}
